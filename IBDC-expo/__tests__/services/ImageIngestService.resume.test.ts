import {DAOAccessor} from "@/services/DAOAdapter";
import {
    EventNotification,
    IBDCCommunicationService,
    ImageChunk,
    ImageInfo,
} from "@/services/IBDCCommunicationService";
import {ImageStorage} from "@/services/ExpoImageStorage";
import {ImageIngestService} from "@/services/ImageIngestService";

type EventListener = (event: EventNotification) => void;
type ImageInfoListener = (info: ImageInfo) => void;
type ImageChunkListener = (chunk: ImageChunk) => void;

function createHarness() {
    const listeners: {
        event?: EventListener;
        imageInfo?: ImageInfoListener;
        imageChunk?: ImageChunkListener;
    } = {};
    const requestImageTransfer = jest.fn().mockResolvedValue(undefined);
    const sendEventTransferAck = jest.fn().mockResolvedValue(undefined);
    const communicationService = {
        onEventNotifications: jest.fn((listener: EventListener) => {
            listeners.event = listener;
            return () => {};
        }),
        onImageInfo: jest.fn((listener: ImageInfoListener) => {
            listeners.imageInfo = listener;
            return () => {};
        }),
        onImageChunk: jest.fn((listener: ImageChunkListener) => {
            listeners.imageChunk = listener;
            return () => {};
        }),
        requestImageTransfer,
        sendEventTransferAck,
    } as unknown as IBDCCommunicationService;
    const imageStorage: ImageStorage = {
        saveImage: jest.fn(() => "file:///image.jpg"),
    };
    const daoAccessor = {
        createSession: jest.fn().mockResolvedValue(undefined),
        createIncident: jest.fn().mockResolvedValue(undefined),
        createIncidentImage: jest.fn().mockResolvedValue(undefined),
        getAllSessions: jest.fn().mockResolvedValue([]),
    } as unknown as DAOAccessor;
    const imageIngestService = new ImageIngestService(
        communicationService,
        imageStorage,
        daoAccessor,
    );

    return {
        communicationService,
        requestImageTransfer,
        sendEventTransferAck,
        imageStorage,
        daoAccessor,
        imageIngestService,
        emitEvent(event: EventNotification) {
            if (!listeners.event) {
                throw new Error("EventNotification listener was not registered");
            }
            listeners.event(event);
        },
        emitImageInfo(info: ImageInfo) {
            if (!listeners.imageInfo) {
                throw new Error("ImageInfo listener was not registered");
            }
            listeners.imageInfo(info);
        },
        emitImageChunk(chunk: ImageChunk) {
            if (!listeners.imageChunk) {
                throw new Error("ImageChunk listener was not registered");
            }
            listeners.imageChunk(chunk);
        },
    };
}

function makeEvent(imageCount: number): EventNotification {
    return {
        eventId: 42,
        distanceCm: 100,
        timeOffsetMs: 0,
        imageCount,
        imageFormat: "IMAGE_FORMAT_JPEG",
    };
}

function makeImageInfo(imageIndex: number, totalChunks: number): ImageInfo {
    return {
        eventId: 42,
        imageIndex,
        imageSizeBytes: totalChunks,
        totalChunks,
        imageFormat: "IMAGE_FORMAT_JPEG",
    };
}

function makeChunk(
    chunkSequence: number,
    totalChunks: number,
    isLastChunk = false,
    imageIndex = 0,
): ImageChunk {
    return {
        eventId: 42,
        imageIndex,
        chunkSequence,
        isLastChunk,
        payload: new Uint8Array([chunkSequence]),
        totalChunks,
    };
}

function createDeferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((complete) => {
        resolve = () => complete();
    });
    return {promise, resolve};
}

describe("ImageIngestService transfer recovery", () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.spyOn(console, "warn").mockImplementation(() => {});
        jest.spyOn(console, "log").mockImplementation(() => {});
    });

    afterEach(() => {
        jest.clearAllTimers();
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    test("requests the first missing chunk and throttles duplicate resume requests", async () => {
        const harness = createHarness();
        harness.emitEvent(makeEvent(1));
        harness.emitImageInfo(makeImageInfo(0, 3));
        harness.emitImageChunk(makeChunk(0, 3));
        harness.emitImageChunk(makeChunk(2, 3, true));

        expect(harness.requestImageTransfer).toHaveBeenNthCalledWith(1, 42, 0, 0);
        expect(harness.requestImageTransfer).toHaveBeenNthCalledWith(2, 42, 0, 1);

        harness.emitImageChunk(makeChunk(2, 3, true));
        expect(harness.requestImageTransfer).toHaveBeenCalledTimes(2);

        await jest.advanceTimersByTimeAsync(3001);
        harness.emitImageChunk(makeChunk(2, 3, true));
        expect(harness.requestImageTransfer).toHaveBeenCalledTimes(3);
        expect(harness.requestImageTransfer).toHaveBeenLastCalledWith(42, 0, 1);
    });

    test("requests a missing chunk after five seconds without image activity", async () => {
        const harness = createHarness();
        harness.emitEvent(makeEvent(1));
        harness.emitImageInfo(makeImageInfo(0, 3));

        await jest.advanceTimersByTimeAsync(4000);
        harness.emitImageChunk(makeChunk(0, 3));
        await jest.advanceTimersByTimeAsync(4999);
        expect(harness.requestImageTransfer).toHaveBeenCalledTimes(1);

        await jest.advanceTimersByTimeAsync(1);
        expect(harness.requestImageTransfer).toHaveBeenNthCalledWith(2, 42, 0, 1);

        await jest.advanceTimersByTimeAsync(5000);
        expect(harness.requestImageTransfer).toHaveBeenNthCalledWith(3, 42, 0, 1);
    });

    test("logs a failed resume request", async () => {
        const harness = createHarness();
        const requestError = new Error("BLE write failed");
        const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
        harness.emitEvent(makeEvent(1));
        harness.requestImageTransfer.mockRejectedValueOnce(requestError);
        harness.emitImageInfo(makeImageInfo(0, 2));
        harness.emitImageChunk(makeChunk(1, 2, true));

        await Promise.resolve();
        expect(errorLog).toHaveBeenCalledWith(
            "ImageIngestService: failed to resume event 42 image 0 from chunk 0:",
            requestError,
        );
    });

    test("clears the image timer when an image finishes and logs partial event progress", async () => {
        const harness = createHarness();
        harness.emitEvent(makeEvent(2));
        harness.emitImageInfo(makeImageInfo(0, 1));
        harness.emitImageChunk(makeChunk(0, 1, true));

        expect(harness.imageStorage.saveImage).toHaveBeenCalledTimes(1);
        expect(console.log).toHaveBeenCalledWith(
            "ImageIngestService: event 42 received 1/2 images.",
        );
        expect(jest.getTimerCount()).toBe(0);
    });

    test("ignores resent tail chunks after an image is saved", () => {
        const harness = createHarness();
        harness.emitEvent(makeEvent(2));
        harness.emitImageInfo(makeImageInfo(1, 3));
        harness.emitImageChunk(makeChunk(0, 3, false, 1));
        harness.emitImageInfo(makeImageInfo(0, 3));
        harness.emitImageChunk(makeChunk(0, 3));
        harness.emitImageChunk(makeChunk(2, 3, true));

        expect(harness.requestImageTransfer).toHaveBeenLastCalledWith(42, 0, 1);

        harness.emitImageChunk(makeChunk(1, 3));
        harness.emitImageChunk(makeChunk(2, 3, true));
        expect(harness.imageStorage.saveImage).toHaveBeenCalledTimes(1);
        expect(harness.imageIngestService.getPendingEvents().get(42)?.images.has(0)).toBe(false);

        const requestCount = harness.requestImageTransfer.mock.calls.length;
        harness.emitImageInfo(makeImageInfo(0, 3));
        harness.emitImageChunk(makeChunk(2, 3, true));

        expect(harness.requestImageTransfer).toHaveBeenCalledTimes(requestCount);
        expect(harness.imageStorage.saveImage).toHaveBeenCalledTimes(1);
        expect(harness.imageIngestService.getPendingEvents().get(42)?.images.has(0)).toBe(false);
    });

    test("finalizes only once while incident persistence is pending", async () => {
        const harness = createHarness();
        const incidentStarted = createDeferred();
        const incidentPersistence = createDeferred();
        const acknowledgementSent = createDeferred();
        const createIncident = jest.spyOn(harness.daoAccessor, "createIncident");
        createIncident.mockImplementation(async () => {
            incidentStarted.resolve();
            await incidentPersistence.promise;
        });
        const sendAck = harness.sendEventTransferAck;
        sendAck.mockImplementation(async () => {
            acknowledgementSent.resolve();
        });

        harness.emitEvent(makeEvent(1));
        harness.emitImageInfo(makeImageInfo(0, 1));
        harness.emitImageChunk(makeChunk(0, 1, true));
        await incidentStarted.promise;

        harness.emitImageChunk(makeChunk(0, 1, true));
        harness.emitEvent(makeEvent(1));
        expect(createIncident).toHaveBeenCalledTimes(1);
        expect(sendAck).not.toHaveBeenCalled();

        incidentPersistence.resolve();
        await acknowledgementSent.promise;
        expect(createIncident).toHaveBeenCalledTimes(1);
        expect(sendAck).toHaveBeenCalledTimes(1);
    });

    test("resumes a partial image transfer after reconnect and acknowledges it once", async () => {
        const harness = createHarness();
        const acknowledgementSent = createDeferred();
        harness.sendEventTransferAck.mockImplementation(async () => {
            acknowledgementSent.resolve();
        });

        harness.emitEvent(makeEvent(1));
        harness.emitImageInfo(makeImageInfo(0, 3));
        harness.emitImageChunk(makeChunk(0, 3));
        harness.emitImageChunk(makeChunk(2, 3, true));
        expect(harness.requestImageTransfer).toHaveBeenLastCalledWith(42, 0, 1);

        harness.imageIngestService.pauseTransfers();
        harness.emitEvent(makeEvent(1));
        expect(harness.requestImageTransfer).toHaveBeenLastCalledWith(42, 0, 1);

        harness.emitImageChunk(makeChunk(1, 3));
        harness.emitImageChunk(makeChunk(2, 3, true));
        await acknowledgementSent.promise;
        await Promise.resolve();

        expect(harness.imageStorage.saveImage).toHaveBeenCalledTimes(1);
        expect(harness.daoAccessor.createIncidentImage).toHaveBeenCalledTimes(1);
        expect(harness.sendEventTransferAck).toHaveBeenCalledTimes(1);
        expect(harness.imageIngestService.getPendingEventSize()).toBe(0);
    });

    test("pauses image retries on disconnect and clears resume throttling", async () => {
        const harness = createHarness();
        harness.emitEvent(makeEvent(1));
        harness.emitImageInfo(makeImageInfo(0, 3));
        harness.emitImageChunk(makeChunk(0, 3));
        harness.emitImageChunk(makeChunk(2, 3, true));
        expect(harness.requestImageTransfer).toHaveBeenLastCalledWith(42, 0, 1);

        harness.imageIngestService.pauseTransfers();
        harness.emitImageChunk(makeChunk(2, 3, true));
        expect(harness.requestImageTransfer).toHaveBeenCalledTimes(3);

        harness.imageIngestService.pauseTransfers();
        await jest.advanceTimersByTimeAsync(10_000);
        expect(harness.requestImageTransfer).toHaveBeenCalledTimes(3);
    });

    test("saves all images and acknowledges the event once on the happy path", async () => {
        const harness = createHarness();
        const acknowledgementSent = createDeferred();
        const sendAck = harness.sendEventTransferAck;
        sendAck.mockImplementation(async () => {
            acknowledgementSent.resolve();
        });

        harness.emitEvent(makeEvent(2));
        for (const imageIndex of [0, 1]) {
            harness.emitImageInfo(makeImageInfo(imageIndex, 3));
            harness.emitImageChunk(makeChunk(0, 3, false, imageIndex));
            harness.emitImageChunk(makeChunk(1, 3, false, imageIndex));
            harness.emitImageChunk(makeChunk(2, 3, true, imageIndex));
        }

        await acknowledgementSent.promise;
        expect(harness.daoAccessor.createIncident).toHaveBeenCalledTimes(1);
        expect(harness.daoAccessor.createIncidentImage).toHaveBeenCalledTimes(2);
        expect(sendAck).toHaveBeenCalledTimes(1);
    });
});
