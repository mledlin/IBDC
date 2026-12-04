import {waitFor} from "@testing-library/react-native";
import {IBDCCommsToAppEndpointProvider} from "@/__tests__/factories/IBDCCommsToAppEndpointProvider";
import {EventNotification} from "@/services/IBDCCommunicationService";

test("transfers simulated event images and acknowledges the event", async () => {
    const environment = new IBDCCommsToAppEndpointProvider();
    const eventPromise = new Promise<EventNotification>((resolve) => {
        environment.ibdcCommsService.onEventNotifications(resolve);
    });

    await environment.triggerEvent();
    const event = await eventPromise;

    expect(event.eventId).toBe(1);
    expect(event.imageCount).toBe(environment.ibdc.getState().imagesPerEventSetting);

    await waitFor(() => {
        expect(environment.daoAdapter.createIncident).toHaveBeenCalledTimes(1);
        expect(environment.daoAdapter.createIncidentImage).toHaveBeenCalledTimes(event.imageCount);
        expect(environment.ibdc.getState().pendingEventCount).toBe(0);
    });

    expect(environment.imageStorage.saveImage).toHaveBeenCalledTimes(event.imageCount);
    expect(environment.daoAdapter.createSession).toHaveBeenCalledTimes(1);
});
