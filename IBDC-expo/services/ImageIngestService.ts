// Bridges incoming BLE event/image messages to on-disk files and database rows
import {EventNotification, IBDCCommunicationService, ImageChunk, ImageInfo} from "./IBDCCommunicationService";
import {concatUint8Arrays} from "@/utils/base64";
import { SessionManager } from "@/hooks/SessionManager";
import {ImageStorage} from "@/services/ExpoImageStorage";
import {DAOAccessor} from "./DAOAdapter";
import { ActiveSessionPersistence, type LocationSource } from "@/hooks/ActiveSession";
import type { Coordinates } from "./GPSOffset";

/** Tracks chunks collected for an image that has not yet been assembled. */
interface PendingImage {
    /** Expected number of chunks in this image. */
    totalChunks: number;
    /** Protobuf image-format enum name, when supplied by image metadata. */
    imageFormat?: string;
    /** Received image chunks keyed by their zero-based sequence number. */
    chunks: Map<number, Uint8Array>;
    /** Timer for detecting an inactive image transfer. */
    inactivityTimeout: ReturnType<typeof setTimeout> | null;
    /** Most recent resume request sent for this image. */
    lastResumeRequest?: {
        chunkSequence: number;
        requestedAt: number;
    };
}

/** Tracks metadata and downloaded image paths for an event in progress. */
interface PendingEvent {
    /** Number of images expected for the event. */
    imageCount: number;
    /** ISO timestamp at which the event was detected. */
    detectedAt: string;
    location: Promise<Coordinates | null>;
    sessionId?: Promise<string>;
    finalizing: boolean;
    /** Images that are still being received or assembled, keyed by image index. */
    images: Map<number, PendingImage>;
    /** Paths of completed image files, keyed by image index. */
    imagePaths: Map<number,string>;
}


/**
 * Maps a protobuf image format to its filename extension.
 * @param imageFormat Protobuf image-format enum name.
 * @returns `png` for PNG images; `jpg` otherwise.
 */
function extensionForFormat(imageFormat: string | undefined): string {
    switch (imageFormat) {
        case "IMAGE_FORMAT_PNG":
            return "png";
        case "IMAGE_FORMAT_JPEG":
        default:
            return "jpg";
    }
}

const IMAGE_INACTIVITY_TIMEOUT_MS = 5000;
const RESUME_REQUEST_THROTTLE_MS = 3000;

/**
 * Receives device events and image chunks, persists complete incident images,
 * creates corresponding database records, and acknowledges completed transfers.
 */
export class ImageIngestService {
    private readonly communicationService: IBDCCommunicationService;
    /** Events currently being downloaded, keyed by device-assigned event identifier. */
    private pendingEvents = new Map<number, PendingEvent>();

    private imageStorage: ImageStorage;
    private daoAccessor: DAOAccessor;
    private sessionManager: SessionManager;
    private ride?: { gps?: ActiveSessionPersistence; sessionId: Promise<string>; startedAt: number };


    constructor(communicationService: IBDCCommunicationService, imageStorage: ImageStorage,
                daoAccess: DAOAccessor, private readonly locationSource?: LocationSource) {
        this.communicationService = communicationService;
        this.communicationService.onEventNotifications(this.handleEventNotification);
        this.communicationService.onImageInfo(this.handleImageInfo);
        this.communicationService.onImageChunk(this.handleImageChunk);
        this.imageStorage = imageStorage;
        this.daoAccessor = daoAccess;

        // No dependency injection here. This class does not interface hardware.
        this.sessionManager = new SessionManager(this.daoAccessor);
    }

    /**
     * Creates or selects a session for a device connection.
     * @param connectionTime Time at which the connection was established.
     * @returns The identifier of the resulting session.
     */
    public async createConnectionSession(connectionTime: Date): Promise<string> {
        this.endConnectionSession();
        const startedAt = connectionTime.getTime();
        const ride = {
            gps: this.locationSource && new ActiveSessionPersistence(startedAt, this.locationSource),
            sessionId: this.sessionManager.createSession(connectionTime),
            startedAt,
        };
        this.ride = ride;
        try {
            return await ride.sessionId;
        } catch (error) {
            if (this.ride === ride) this.endConnectionSession();
            throw error;
        }
    }

    public endConnectionSession(): void {
        this.ride?.gps?.stop();
        this.ride = undefined;
    }

    /** Starts tracking an event notification and requests its image transfer. */
    private handleEventNotification = (event: EventNotification) => {
        const existingEvent = this.pendingEvents.get(event.eventId);
        if (existingEvent) {
            if (existingEvent.finalizing) {
                console.log(`ImageIngestService: event ${event.eventId} is already finalizing.`);
                return;
            }

            let imageIndex = 0;
            while (imageIndex < existingEvent.imageCount && existingEvent.imagePaths.has(imageIndex)) {
                imageIndex++;
            }

            if (imageIndex === existingEvent.imageCount) {
                void this.finalizeIncidentOnce(event.eventId, existingEvent).catch((error) => {
                    console.error(`ImageIngestService: failed to finalize event ${event.eventId}:`, error);
                });
                return;
            }

            const pendingImage = existingEvent.images.get(imageIndex);
            const chunkSequence = pendingImage
                ? this.findFirstMissingChunk(pendingImage) ?? 0
                : 0;
            console.log(
                `ImageIngestService: resuming event ${event.eventId} from image ${imageIndex} chunk ${chunkSequence}.`
            );
            this.communicationService.requestImageTransfer(event.eventId, imageIndex, chunkSequence).catch((error) => {
                console.error(
                    `ImageIngestService: failed to resume event ${event.eventId} from image ${imageIndex} chunk ${chunkSequence}:`,
                    error,
                );
            });
            return;
        }

        const receivedAt = Date.now();
        const detectedTime = receivedAt - event.timeOffsetMs;
        const detectedAt = new Date(detectedTime).toISOString();
        const ride = this.ride && detectedTime >= this.ride.startedAt ? this.ride : undefined;
        console.log(
            "ImageIngestService: EventNotification", event.eventId, "images:", event.imageCount
        );
        const pending: PendingEvent = {
            imageCount: event.imageCount,
            detectedAt,
            sessionId: ride?.sessionId,
            location: ride?.gps?.incidentLocation(receivedAt, event.timeOffsetMs) ?? Promise.resolve(null),
            finalizing: false,
            images: new Map(),
            imagePaths: new Map(),
        };
        this.pendingEvents.set(event.eventId, pending);
        if (event.imageCount === 0) {
            void this.finalizeIncidentOnce(event.eventId, pending).catch(error =>
                console.error("ImageIngestService: failed to save incident", error));
            return;
        }

        this.communicationService.requestImageTransfer(event.eventId, 0, 0).catch((error) => {
            console.log(`ImageIngestService: failed to request images for event ${event.eventId}:`, error)
        });
    };


    /** Records image metadata for an event currently being ingested. */
    private handleImageInfo = (info: ImageInfo) => {
        const pendingEvent = this.pendingEvents.get(info.eventId);
        if(!pendingEvent) {
            console.warn(`ImageIngestService: ImageInfo for unknown event ${info.eventId}:`);
            return;
        }
        if (pendingEvent.imagePaths.has(info.imageIndex)) {
            return;
        }
        console.log("ImageIngestService: ImageInfo", info.eventId,info.imageIndex, "chunks:", info.totalChunks);

        let pendingImage = pendingEvent.images.get(info.imageIndex);
        if (!pendingImage) {
            pendingImage = {
                totalChunks: info.totalChunks,
                imageFormat: info.imageFormat,
                chunks: new Map(),
                inactivityTimeout: null,
            };
            pendingEvent.images.set(info.imageIndex, pendingImage);
        } else {
            pendingImage.totalChunks = info.totalChunks;
            pendingImage.imageFormat = info.imageFormat;
        }
        this.resetImageInactivityTimeout(info.eventId, info.imageIndex, pendingEvent, pendingImage);
    };

    /** Stores an incoming image chunk and assembles the image once complete. */
    private handleImageChunk = (chunk: ImageChunk) => {
        const pendingEvent = this.pendingEvents.get(chunk.eventId);
        if (!pendingEvent) {
            console.warn(`ImageIngestService: ImageChunk for unknown event ${chunk.eventId}, ignoring.`);
            return;
        }
        if (pendingEvent.imagePaths.has(chunk.imageIndex)) {
            return;
        }
        // ---
        console.log("Handling chunk " + chunk.chunkSequence + " out of " +
        chunk.totalChunks + " with image Id " + chunk.imageIndex);

        let pendingImage = pendingEvent.images.get(chunk.imageIndex);
        if (!pendingImage) {
            // Chunk arrived before ImageInfo - start tracking from the chunk's own totalChunks.
            pendingImage = {
                totalChunks: chunk.totalChunks,
                chunks: new Map(),
                inactivityTimeout: null,
            };
            pendingEvent.images.set(chunk.imageIndex, pendingImage);
        }
 
        pendingImage.chunks.set(chunk.chunkSequence, chunk.payload);
        this.resetImageInactivityTimeout(chunk.eventId, chunk.imageIndex, pendingEvent, pendingImage);
 
        if (chunk.isLastChunk || pendingImage.chunks.size >= pendingImage.totalChunks) {
            console.log("ImageIngestService: Complete image")
            this.finishImage(chunk.eventId, chunk.imageIndex, pendingEvent, pendingImage).catch((error) => {
                console.error(
                    `ImageIngestService: failed to finish image ${chunk.imageIndex} for event ${chunk.eventId}:`,
                    error
                );
            });
        }
        // --
    };
 
    /**
     * Assembles an image from its ordered chunks, writes it to disk, and checks
     * whether all images for the event are ready to finalize.
     */
    private async finishImage(
        eventId: number,
        imageIndex: number,
        pendingEvent: PendingEvent,
        pendingImage: PendingImage
    ): Promise<void> {
        const orderedChunks: Uint8Array[] = [];
        const missingChunk = this.findFirstMissingChunk(pendingImage);
        if (missingChunk !== null) {
            console.warn(
                `ImageIngestService: missing chunk ${missingChunk}/${pendingImage.totalChunks} for event ${eventId} image ${imageIndex}, requesting retransmit.`
            );
            await this.requestImageResume(eventId, imageIndex, missingChunk, pendingImage);
            return;
        }

        for (let i = 0; i < pendingImage.totalChunks; i++) {
            const chunkBytes = pendingImage.chunks.get(i);
            if (!chunkBytes) {
                return;
            }
            orderedChunks.push(chunkBytes);
        }
 
        this.clearImageInactivityTimeout(pendingImage);
        const assembled = concatUint8Arrays(orderedChunks);
        const extension = extensionForFormat(pendingImage.imageFormat);

        const imageName: string = `event_${eventId}_image_${imageIndex}.${extension}`;
        const fileUri: string = this.imageStorage.saveImage(imageName, assembled);

        pendingEvent.imagePaths.set(imageIndex, fileUri);
        pendingEvent.images.delete(imageIndex);
 
        if (pendingEvent.imagePaths.size === pendingEvent.imageCount) {
            await this.finalizeIncidentOnce(eventId, pendingEvent);
        } else {
            console.log(
                `ImageIngestService: event ${eventId} received ${pendingEvent.imagePaths.size}/${pendingEvent.imageCount} images.`
            );
        }
    }

    /** Finds the first chunk sequence not yet received for an image. */
    private findFirstMissingChunk(pendingImage: PendingImage): number | null {
        for (let chunkSequence = 0; chunkSequence < pendingImage.totalChunks; chunkSequence++) {
            if (!pendingImage.chunks.has(chunkSequence)) {
                return chunkSequence;
            }
        }
        return null;
    }

    /** Sends a throttled request to resume an image at its first missing chunk. */
    private async requestImageResume(
        eventId: number,
        imageIndex: number,
        chunkSequence: number,
        pendingImage: PendingImage,
    ): Promise<void> {
        const now = Date.now();
        const lastRequest = pendingImage.lastResumeRequest;
        if (
            lastRequest?.chunkSequence === chunkSequence &&
            now - lastRequest.requestedAt <= RESUME_REQUEST_THROTTLE_MS
        ) {
            return;
        }

        pendingImage.lastResumeRequest = {chunkSequence, requestedAt: now};
        try {
            await this.communicationService.requestImageTransfer(eventId, imageIndex, chunkSequence);
        } catch (error) {
            console.error(
                `ImageIngestService: failed to resume event ${eventId} image ${imageIndex} from chunk ${chunkSequence}:`,
                error,
            );
        }
    }

    /** Restarts the inactivity timer for an image that is still being received. */
    private resetImageInactivityTimeout(
        eventId: number,
        imageIndex: number,
        pendingEvent: PendingEvent,
        pendingImage: PendingImage,
    ): void {
        this.clearImageInactivityTimeout(pendingImage);
        pendingImage.inactivityTimeout = setTimeout(() => {
            pendingImage.inactivityTimeout = null;
            if (
                this.pendingEvents.get(eventId) !== pendingEvent ||
                pendingEvent.images.get(imageIndex) !== pendingImage
            ) {
                return;
            }

            const missingChunk = this.findFirstMissingChunk(pendingImage);
            if (missingChunk === null) {
                return;
            }

            console.warn(
                `ImageIngestService: event ${eventId} image ${imageIndex} inactive, requesting chunk ${missingChunk}.`
            );
            void this.requestImageResume(eventId, imageIndex, missingChunk, pendingImage);
            this.resetImageInactivityTimeout(eventId, imageIndex, pendingEvent, pendingImage);
        }, IMAGE_INACTIVITY_TIMEOUT_MS);
    }

    /** Cancels the inactivity timer associated with an image. */
    private clearImageInactivityTimeout(pendingImage: PendingImage): void {
        if (pendingImage.inactivityTimeout !== null) {
            clearTimeout(pendingImage.inactivityTimeout);
            pendingImage.inactivityTimeout = null;
        }
    }

    /**
     * Pauses pending image-transfer timers without discarding received chunks.
     * Resume requests are reset so a reconnect can immediately request the
     * first missing chunk again.
     */
    public pauseTransfers(): void {
        for (const pendingEvent of this.pendingEvents.values()) {
            for (const pendingImage of pendingEvent.images.values()) {
                this.clearImageInactivityTimeout(pendingImage);
                delete pendingImage.lastResumeRequest;
            }
        }
    }

    /** Finalizes an event once at a time and allows retry if persistence fails. */
    private async finalizeIncidentOnce(eventId: number, pendingEvent: PendingEvent): Promise<void> {
        if (pendingEvent.finalizing) {
            return;
        }

        pendingEvent.finalizing = true;
        try {
            await this.finalizeIncident(eventId, pendingEvent);
        } catch (error) {
            pendingEvent.finalizing = false;
            throw error;
        }
    }
 
    /**
     * Creates the incident and image database records, acknowledges the event,
     * and removes its completed transfer state.
     */
    private async finalizeIncident(eventId: number, pendingEvent: PendingEvent): Promise<void> {
        for (const pendingImage of pendingEvent.images.values()) {
            this.clearImageInactivityTimeout(pendingImage);
        }
        console.log("Finalizing Incident", eventId);
        await this.saveIncident(eventId, pendingEvent);
    }

    private async saveIncident(eventId: number, pendingEvent: PendingEvent): Promise<void> {
        const occurrenceTime = new Date(pendingEvent.detectedAt);
        const sessionId = await (pendingEvent.sessionId ?? this.sessionManager.getOrCreateSession(occurrenceTime));
        const coordinates = await pendingEvent.location;
        const incidentId = `incident-${eventId}-${Date.now()}`;

        //Best image just gets set to the first image, will need to find a better way later.
        const firstImageIndex = Math.min(...pendingEvent.imagePaths.keys());
        const bestImageId = pendingEvent.imageCount ? `${incidentId}-image-${firstImageIndex}` : null;

        await this.daoAccessor.createIncident(
            incidentId,
            sessionId,
            coordinates?.latitude ?? null,
            coordinates?.longitude ?? null,
            null, // licensePlate
            bestImageId,
            null, // injury
            null, // severityOfPass
            0, // driverPresent
            null, // driverInformation
            null, // extraComment
            null, // vehicleMake
            null, // vehicleModel
            null, // vehicleColor
            null, // vehicleYear
            pendingEvent.detectedAt
        );
 
        for (const [imageIndex, filePath] of pendingEvent.imagePaths.entries()) {
            await this.daoAccessor.createIncidentImage(
                `${incidentId}-image-${imageIndex}`,
                incidentId,
                filePath,
                null,
                "device"
            );
        }
 
        await this.communicationService.sendEventTransferAck(eventId);
 
        this.pendingEvents.delete(eventId);

        console.log(`ImageIngestService: event ${eventId} saved and acknowledged`)
    }

    public getPendingEventSize() {
        return this.pendingEvents.size;
    }

    public getPendingEvents() {
        return this.pendingEvents;
    }
}
 