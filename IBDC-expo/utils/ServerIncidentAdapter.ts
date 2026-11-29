import { File } from "expo-file-system";
import { convertImage } from "@/utils/ImageConverter";
import {
    createIncidentRequest,
    type ServerRequest,
    type IncidentPhoto,
    type OffenderVehicle,
} from "@/protobuf/ServerProtobufService";

/* Local SQLite records returned by getSessionHistoryData(). */
export type UploadableIncident = {
    id: string;
    created_time: string;
    latitude?: number | null;
    longitude?: number | null;
    license_plate?: string | null;
    vehicle_make?: string | null;
    vehicle_model?: string | null;
    vehicle_color?: string | null;
    best_image_id?: string | null;
    imageFiles?: Array<{ id: string; file_path: string }>;
};

export type IncidentUploadOptions = {
    userId: string;
    deviceEventId: number;
    // Populate these when the BLE/device protocol provides them.
    distanceCm?: number;
    timeOffsetMs?: number;
};

function optionalText(value: string | null | undefined): string | undefined {
    return value?.trim() || undefined;
}

function requireUint32(value: number, field: string): void {
    if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) {
        throw new Error(`${field} must be a uint32 integer.`);
    }
}

/**
 * Maps one SQLite incident to the server SubmitIncidentRequest.
 * Sends only the selected best image, never all incident photos.
 */
export async function buildIncidentUploadRequest(
    incident: UploadableIncident,
    options: IncidentUploadOptions
): Promise<ServerRequest> {
    if (!options.userId.trim()) {
        throw new Error("A server user ID is required to submit an incident.");
    }
    requireUint32(options.deviceEventId, "deviceEventId");
    if (options.distanceCm !== undefined) requireUint32(options.distanceCm, "distanceCm");
    if (options.timeOffsetMs !== undefined) requireUint32(options.timeOffsetMs, "timeOffsetMs");

    const timestamp = Date.parse(incident.created_time);
    if (!Number.isFinite(timestamp) || timestamp < 0) {
        throw new Error(`Incident ${incident.id} has an invalid created_time.`);
    }

    const hasLatitude = incident.latitude != null;
    const hasLongitude = incident.longitude != null;
    if (hasLatitude !== hasLongitude) {
        throw new Error("Incident has only one GPS coordinate.");
    }
    if (hasLatitude && (
        !Number.isFinite(incident.latitude) || !Number.isFinite(incident.longitude) ||
        incident.latitude! < -90 || incident.latitude! > 90 ||
        incident.longitude! < -180 || incident.longitude! > 180
    )) {
        throw new Error("Incident GPS coordinates are invalid.");
    }

    const photos: IncidentPhoto[] = [];
    if (incident.best_image_id) {
        const best = incident.imageFiles?.find(image => image.id === incident.best_image_id);
        if (!best) throw new Error("Selected best image was not found in the incident data.");

        if (best.file_path.startsWith("file://")) {
            const jpegUri = await convertImage(best.file_path);
            const image = new File(jpegUri);
            if (!image.exists) throw new Error(`Best image file does not exist: ${jpegUri}`);

            const imageData = await image.bytes();
            if (imageData.length === 0) throw new Error("Best image file is empty.");
            photos.push({
                imageIndex: 0,
                format: "JPEG",
                imageData,
                containsSensitiveData: true, // Raw image has not been anonymized.
            });
        } else {
            // Mock image references such as "example1" are not filesystem files.
            console.warn("Skipping non-file best image for incident:", incident.id);
        }
    }

    const vehicleInfo: OffenderVehicle = {
        licensePlate: optionalText(incident.license_plate),
        vehicleMake: optionalText(incident.vehicle_make),
        vehicleModel: optionalText(incident.vehicle_model),
        vehicleColor: optionalText(incident.vehicle_color),
    };
    const hasVehicleInfo = Object.values(vehicleInfo).some(value => value !== undefined);

    return createIncidentRequest(
        options.userId.trim(),
        {
            deviceEventId: options.deviceEventId,
            timestampMs: String(timestamp),
            ...(hasLatitude ? {
                location: {
                    latitude: incident.latitude!,
                    longitude: incident.longitude!,
                },
            } : {}),
            ...(options.distanceCm !== undefined ? {distanceCm: options.distanceCm} : {}),
            ...(options.timeOffsetMs !== undefined ? {timeOffsetMs: options.timeOffsetMs} : {}),
            isAnonymized: false,
        },
        photos,
        hasVehicleInfo ? vehicleInfo : undefined
    );
}
