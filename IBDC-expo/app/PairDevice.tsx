/**
 * Device pairing screen.
 *
 * This screen gives a simple pairing workflow.
 */

import React, {useState} from "react";
import {Alert, Text, View, StyleSheet, Pressable, ScrollView} from "react-native";
import {Ionicons} from "@expo/vector-icons";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import BluetoothDeviceModal from "@/components/ui/BluetoothDeviceModal";
import {BleDeviceInfo} from "@/ble/BleAdapter";
import {useDevice} from "@/context/DeviceContext";
import {useRouter} from "expo-router";
import {useTheme} from "@/context/ThemeContext";



/**
 * Fallback color constants used in the stylesheet.
 *
 * Mostly overridden by the active theme.
 */
const COLORS = {
    primaryBlue: "#2563eb",
    darkBlue: "#1e3a8a",
    lightBlue: "#eff6ff",

    primaryRed: "#dc2626",
    lightRed: "#fee2e2",

    textDark: "#111827",
    textLight: "#6b7280",

    border: "#e5e7eb",
    background: "#f8fafc",
    white: "#ffffff",
};

/**
 * Renders the pairing screen and manages device selection.
 *
 * This component:
 * - Displays a short pairing guide.
 * - Shows the Bluetooth device.
 * - Stores the chosen device in DeviceContext.
 *
 * @returns The pair-device screen UI.
 */
export default function PairDevice() {
    const {theme} = useTheme();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const {devices, scan, connect} = useDevice();
    const [modalVisible, setModalVisible] = useState(false);
    const [isScanning, setIsScanning] = useState(false);

    /**
     * scans for available BLE devices and opens the device selection modal.
     */
    const handleScan = async () => {
        try {
            setIsScanning(true);
            await scan();
            setModalVisible(true);
        } catch (error) {
            console.error("Error scanning for devices:", error);
            const message = error instanceof Error ? error.message : String(error);
            Alert.alert("BLE scan failed", message);
        } finally {
            setIsScanning(false);
        }
    };


    /**
     * Saves the chosen device into shared device state, marks it as connected, closes the modal,
     * and returns to the previous screen.
     *
     * @param device The device selected from the modal list.
     */
    const handleSelectDevice = async (device: BleDeviceInfo) => {
        try {
            await connect(device.id);
            setModalVisible(false);
            router.back();
        } catch (error) {
            //add actual error handling here. For now, just log the error to the console.
            console.error("Error connecting to device:", error);
        }
    };

    return (
        <View style={[styles.screen, {
            backgroundColor: theme.colors.background,
            paddingLeft: insets.left,
            paddingRight: insets.right
        }]}>
            <View style={[styles.header, {backgroundColor: theme.colors.primary}]}>
                <Text style={[styles.headerText, {color: theme.colors.primaryForeground}]}>Pair Device</Text>
            </View>

            <ScrollView contentContainerStyle={[styles.container, {paddingBottom: insets.bottom + 16}]}>
                <View style={[styles.pictureCard, {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border
                }]}>
                    <View style={[styles.iconBackdrop, {
                        backgroundColor: theme.colors.primary,
                        borderColor: theme.colors.border
                    }]}>
                        <Ionicons name="bluetooth" size={40} color={theme.colors.primaryForeground}/>
                    </View>
                    <Text style={[styles.title, {color: theme.colors.surfaceTextSecondary}]}>Connect your IBDC
                        device</Text>
                    <Text style={[styles.subtitle, {color: theme.colors.surfaceTextSecondary}]}>
                        Turn on Bluetooth, make sure your device is nearby, and tap the button
                        below to search for available devices.
                    </Text>

                    <View style={styles.infoBox}>
                        <Ionicons
                            name="information-circle-outline"
                            size={18}
                            color={theme.colors.danger}
                        />
                        <Text style={[styles.infoText, {color: theme.colors.danger}]}>
                            Keep the device powered on during pairing.
                        </Text>
                    </View>
                </View>

                <Pressable style={[styles.button, {backgroundColor: theme.colors.primary},]} onPress={handleScan}
                           disabled={isScanning}>
                    <Ionicons name="bluetooth-outline" size={18} color={theme.colors.primaryForeground}/>
                    <Text
                        style={[styles.buttonText, {color: theme.colors.primaryForeground}]}>{isScanning ? "Scanning..." : "Scan for Devices"}</Text>
                </Pressable>

                <BluetoothDeviceModal
                    visible={modalVisible}
                    devices={devices}
                    onClose={() => setModalVisible(false)}
                    onSelectDevice={handleSelectDevice}
                />
            </ScrollView>
        </View>
    );
}
// This is where styles are defined. This is a StyleSheet and it is the most common way to
//make styles in react native. 
const styles = StyleSheet.create({
    screen: {
        flex: 1,
        backgroundColor: COLORS.background,
    },

    header: {
        backgroundColor: COLORS.darkBlue,
        paddingHorizontal: 16,
        paddingVertical: 18,
    },
    headerText: {
        color: COLORS.white,
        fontSize: 24,
        fontWeight: "800",
    },
    container: {
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "flex-start",
        padding: 16,
    },
    //defining your own style
    helloWorldTitle: {
        color: "red",
    },
    image: {
        width: 200,
        height: 200,
    },
    button: {
        width: "100%",
        borderRadius: 16,
        paddingVertical: 16,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,

        shadowColor: COLORS.darkBlue,
        shadowOpacity: 0.2,
        shadowRadius: 8,
        shadowOffset: {width: 0, height: 4},
        elevation: 4,
    },

    buttonText: {
        fontWeight: "bold",
        color: "white",
    },
    pictureCard: {
        borderRadius: 24,
        borderWidth: 1,
        padding: 20,
        alignItems: "center",
        marginBottom: 16,

        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 10,
        shadowOffset: {width: 0, height: 4},
        elevation: 4,
    },

    iconBackdrop: {
        width: 72,
        height: 72,
        borderRadius: 36,
        backgroundColor: COLORS.lightBlue,
        alignItems: "center",
        justifyContent: "center",
        marginBottom: 16,
        borderWidth: 1,
        borderColor: "#dbeafe",
    },

    title: {
        fontSize: 24,
        fontWeight: "800",
        color: COLORS.textDark,
        textAlign: "center",
        marginBottom: 8,
    },

    subtitle: {
        fontSize: 15,
        lineHeight: 22,
        textAlign: "center",
        marginBottom: 18,
    },
    infoBox: {
        width: "100%",
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        backgroundColor: COLORS.lightRed,
        borderRadius: 14,
        paddingHorizontal: 12,
        paddingVertical: 10,
        marginBottom: 18,
    },

    infoText: {
        flex: 1,
        color: "#991b1b",
        fontSize: 13,
        fontWeight: "600",
    },

});
