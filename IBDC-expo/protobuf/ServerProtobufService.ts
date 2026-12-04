
import protobuf from "protobufjs/light";
import schema from "@/protobuf/IBDCServer.json";

/* Protobuf Setup */

const root = protobuf.Root.fromJSON(schema);

const AppToServer = root.lookupType(
    "IBDCServer.Server.AppToServer"
);

const ServerToApp = root.lookupType(
    "IBDCServer.Server.ServerToApp"
);

/* Request Types */

export interface UserAuthRequest {
    usernameOrEmail: string;
    authTokenOrHash: string;
}

export interface IncidentLocation {
    latitude: number;
    longitude: number;
    accuracyMeters?: number;
}

export interface ServerIncident {
    deviceEventId: number;
    timestampMs: string | number;
    location?: IncidentLocation;
    distanceCm?: number;
    timeOffsetMs?: number;
    isAnonymized?: boolean;
}

export interface IncidentPhoto {
    imageIndex: number;
    format: string;
    imageData: Uint8Array;
    containsSensitiveData?: boolean;
}

export interface OffenderVehicle {
    licensePlate?: string;
    stateOrRegion?: string;
    vehicleMake?: string;
    vehicleModel?: string;
    vehicleColor?: string;
}

export interface SubmitIncidentRequest {
    userId: string;
    incident: ServerIncident;
    photos?: IncidentPhoto[];
    vehicleInfo?: OffenderVehicle;
}

export type ServerRequest =
    | {
          userAuthRequest: UserAuthRequest;
          submitIncidentRequest?: never;
      }
    | {
          submitIncidentRequest: SubmitIncidentRequest;
          userAuthRequest?: never;
      };

/* Response Types */

export interface UserAuthResponse {
    authenticated: boolean;
    userId: string;
    sessionToken: string;
    isAdmin: boolean;
}

export interface SubmitIncidentResponse {
    success: boolean;
    serverIncidentId: string;
    message: string;
    timestampMs: string;
}

export interface ServerErrorResponse {
    errorCode: number;
    errorMessage: string;
}

export interface ServerResponse {
    userAuthResponse?: UserAuthResponse;
    submitIncidentResponse?: SubmitIncidentResponse;
    errorResponse?: ServerErrorResponse;
    payload?:
        | "userAuthResponse"
        | "submitIncidentResponse"
        | "errorResponse";
}

/* Request Encoding */

/**
 * Encodes an AppToServer message into Protobuf bytes.
 * length-delimited encoding to match the Java server
 * parseDelimitedFrom() implementation.
 * The returned bytes already include length prefix.
 */
export function encodeServerRequest(
    request: ServerRequest
): Uint8Array {
    const message = AppToServer.fromObject(request);

    const error = AppToServer.verify(message);

    if (error) {
        throw new Error(
            `Invalid server request: ${error}`
        );
    }

    return AppToServer.encodeDelimited(message).finish();
}

/* Response Decoding */

/**
 * Decodes a ServerToApp Protobuf message.
 * The TCP layer must remove length prefix before passing the message bytes
 */
export function decodeServerResponse(
    bytes: Uint8Array
): ServerResponse {
    const message = ServerToApp.decode(bytes);

    return ServerToApp.toObject(message, {
        longs: String,
        enums: String,
        bytes: Uint8Array,
        defaults: true,
        oneofs: true,
    }) as ServerResponse;
}

/* Authentication */

/**
 * Creates an authentication request for the server.
 */
export function createAuthRequest(
    usernameOrEmail: string,
    authTokenOrHash: string
): ServerRequest {
    return {
        userAuthRequest: {
            usernameOrEmail,
            authTokenOrHash,
        },
    };
}

/* Incident Submission */

/**
 * Creates an incident submission request.
 */
export function createIncidentRequest(
    userId: string,
    incident: ServerIncident,
    photos: IncidentPhoto[] = [],
    vehicleInfo?: OffenderVehicle
): ServerRequest {
    return {
        submitIncidentRequest: {
            userId,
            incident,
            photos,
            ...(vehicleInfo
                ? { vehicleInfo }
                : {}),
        },
    };
}

/* Response Helpers */

/**
 * Checks whether authentication succeeded.
 */
export function isAuthenticated(
    response: ServerResponse
): boolean {
    return response.userAuthResponse?.authenticated === true;
}

/**
 * Checks whether an incident was submitted successfully.
 */
export function isIncidentSubmitted(
    response: ServerResponse
): boolean {
    return response.submitIncidentResponse?.success === true;
}

/**
 * Checks whether the server returned an error.
 */
export function isServerError(
    response: ServerResponse
): boolean {
    return response.errorResponse !== undefined;
}

/**
 * Extracts an error message from the server response.
 */
export function getServerErrorMessage(
    response: ServerResponse
): string | null {
    if (!response.errorResponse) {
        return null;
    }

    return response.errorResponse.errorMessage;
}
