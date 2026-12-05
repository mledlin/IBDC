import { getSessionHistoryData } from "@/database/SessionDao";
import { sendTcpRequest } from "@/utils/TCP";
import {
    buildIncidentUploadRequest,
    type IncidentUploadOptions,
    type UploadableIncident,
} from "@/utils/ServerIncidentAdapter";

export type IncidentUploadResult = {
    localIncidentId: string;
    serverIncidentId: string;
    message: string;
    timestampMs: string;
};

/**
 * Loads one SQLite incident, submits it to the Java TCP server,
 * and checks the SubmitIncidentResponse
 */
export async function uploadIncidentById(
    incidentId: string,
    options: IncidentUploadOptions
): Promise<IncidentUploadResult> {
    const sessions = await getSessionHistoryData();
    const incident = sessions
        .flatMap(session => session.incidents ?? [])
        .find(item => item.id === incidentId) as UploadableIncident | undefined;

    if (!incident) throw new Error(`Incident ${incidentId} was not found.`);

    const request = await buildIncidentUploadRequest(incident, options);
    const response = await sendTcpRequest(request);
    const result = response.submitIncidentResponse;

    if (!result) throw new Error("Server did not return a SubmitIncidentResponse.");
    if (!result.success) throw new Error(result.message || "Server rejected the incident.");

    const serverIncidentId = String(result.serverIncidentId ?? "");
    if (!serverIncidentId || serverIncidentId === "0") {
        throw new Error("Server reported success without a valid incident ID.");
    }

    return {
        localIncidentId: incidentId,
        serverIncidentId,
        message: result.message ?? "",
        timestampMs: String(result.timestampMs ?? ""),
    };
}
