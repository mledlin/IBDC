import React from "react";
import {act, renderHook, waitFor} from "@testing-library/react-native";
import {IBDCCommsToAppEndpointProvider} from "@/__tests__/factories/IBDCCommsToAppEndpointProvider";
import {DeviceProvider, useDevice} from "@/context/DeviceContext";

jest.mock("@react-native-async-storage/async-storage", () => ({
    getItem: jest.fn(() => Promise.resolve(null)),
    setItem: jest.fn(() => Promise.resolve()),
}));

let mockRealAdapterShouldThrow = false;

jest.mock("@/ble/RealBleAdapter", () => ({
    RealBleAdapter: class {
        constructor() {
            if (mockRealAdapterShouldThrow) {
                throw new Error("native BLE module unavailable");
            }
        }

        async scan() {
            return [{id: "real-device", name: "Physical IBDC"}];
        }

        async connect() {}
        async disconnect() {}
        async sendData() {}
        onDataReceived() {}
        onDisconnected() {
            return () => {};
        }
        isConnected() {
            return false;
        }
        getConnectedDeviceId() {
            return null;
        }
    },
}));

test("keeps the real adapter active after changing modes and clears mock devices", async () => {
    const endpoint = new IBDCCommsToAppEndpointProvider();
    endpoint.bleAdapter.setDeviceInfo({id: "mock-device", name: "Simulated IBDC"});
    const wrapper = ({children}: {children: React.ReactNode}) => (
        <DeviceProvider dependencies={{
            bleAdapter: endpoint.bleAdapter,
            communicationService: endpoint.ibdcCommsService,
            simulatedDevice: endpoint.ibdc,
            imageIngestService: endpoint.imageIngestService,
        }}>
            {children}
        </DeviceProvider>
    );
    const {result, unmount} = await renderHook(() => useDevice(), {wrapper});

    await act(async () => {
        await result.current.scan();
    });
    await waitFor(() => {
        expect(result.current.devices.map((device) => device.id)).toEqual(["mock-device"]);
    });

    await act(async () => {
        await result.current.setDeviceMode("real");
    });
    await waitFor(() => {
        expect(result.current.devices).toEqual([]);
    });

    await act(async () => {
        await result.current.scan();
    });
    await waitFor(() => {
        expect(result.current.devices.map((device) => device.id)).toEqual(["real-device"]);
    });

    await act(async () => {
        await result.current.setDeviceMode("mock");
    });
    await waitFor(() => {
        expect(result.current.devices).toEqual([]);
    });
    await act(async () => {
        await result.current.scan();
    });
    await waitFor(() => {
        expect(result.current.devices.map((device) => device.id)).toEqual(["mock-device"]);
    });

    await unmount();
    endpoint.ibdc.stop();
});

test("reports real adapter initialization failures without activating real mode", async () => {
    mockRealAdapterShouldThrow = true;

    const endpoint = new IBDCCommsToAppEndpointProvider();
    const wrapper = ({children}: {children: React.ReactNode}) => (
        <DeviceProvider dependencies={{
            bleAdapter: endpoint.bleAdapter,
            communicationService: endpoint.ibdcCommsService,
            simulatedDevice: endpoint.ibdc,
            imageIngestService: endpoint.imageIngestService,
        }}>
            {children}
        </DeviceProvider>
    );
    const {result, unmount} = await renderHook(() => useDevice(), {wrapper});
    let switchError: unknown;

    await act(async () => {
        try {
            await result.current.setDeviceMode("real");
        } catch (error) {
            switchError = error;
        }
    });

    expect(switchError).toBeInstanceOf(Error);
    if (!(switchError instanceof Error)) {
        throw new Error("Expected real adapter initialization to reject with an Error");
    }
    expect(switchError.message).toContain("Unable to initialize the real BLE adapter");
    expect(result.current.deviceMode).toBe("mock");

    await unmount();
    endpoint.ibdc.stop();
});



