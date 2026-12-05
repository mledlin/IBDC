import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import {Platform} from "react-native";
import {subscribeRideLocation} from "@/services/RideLocationTask";

jest.mock("expo-task-manager", () => ({defineTask: jest.fn()}));

jest.mock("expo-location", () => ({
    Accuracy: {High: 4, Highest: 5}, ActivityType: {Fitness: 3},
    requestBackgroundPermissionsAsync: jest.fn(async () => ({granted: true})),
    startLocationUpdatesAsync: jest.fn(async () => {
    }),
    hasStartedLocationUpdatesAsync: jest.fn(async () => true),
    stopLocationUpdatesAsync: jest.fn(async () => {
    }),
}));

test("registers the native ride task, delivers batched fixes, and unregisters after disconnect", async () => {
    const onFix = jest.fn();

    let stop!: () => void;

    await new Promise<void>(resolve => {
        stop = subscribeRideLocation(onFix, resolve);
    });

    const [task, deliver] = (TaskManager.defineTask as jest.Mock).mock.calls[0];

    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledWith(task, expect.objectContaining({
        accuracy: Platform.OS === "ios" ? Location.Accuracy.Highest : Location.Accuracy.High,
        timeInterval: 1000, distanceInterval: 0, pausesUpdatesAutomatically: false,
        foregroundService: expect.objectContaining({killServiceOnDestroy: true}),
    }));

    const fixes = [1000, 2000].map(timestamp => ({timestamp, coords: {latitude: 0, longitude: 0}}));
    await deliver({data: {locations: fixes}});

    expect(onFix.mock.calls).toEqual([[fixes[0]], [fixes[1]]]);
    stop();

    await deliver({data: {locations: fixes}});

    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(task);
    expect(onFix).toHaveBeenCalledTimes(2);
});
