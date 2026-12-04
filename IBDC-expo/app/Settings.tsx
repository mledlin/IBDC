/**
 * Settings screen for the application.
 *
 * This screen provides:
 * - Theme controls.
 * - Display settings for ride session screen.
 * - Deletion of stored data older than a selected age.
 * - Debug tools for generating mock session and incident data.
 */

import React, {useRef, useState} from "react";

import {
    getAllSessions,
    deleteAllSessions,
    deleteSessionsOlderThan,
    getSessionHistoryData,
} from "@/database/SessionDao";

import {
    sqliteMockDataPersistence,
} from "@/database/MockDataPersistence";

import {
    generateMockSessionData,
} from "@/services/MockDataService";

import {
    View,
    Text,
    StyleSheet,
    Switch,
    TouchableOpacity,
    Alert, ScrollView, TextInput, Platform,
} from "react-native";
import useUserUploadPermissions from "@/hooks/useUserUploadPermissions";
import {DefaultServerUploadAdapter} from "@/utils/ServerUploadAdapter";
import {uploadSession} from "@/utils/DataUpload";
import {TCP_CONFIG} from "@/utils/ServerConfig";
import {uploadIncidentById} from "@/utils/TcpIncidentUpload";
import {useTheme} from "@/context/ThemeContext";
import {useDevice} from "@/context/DeviceContext"
import {useRouter} from "expo-router";
import ThemePicker from "@/components/ui/ThemePicker";
import {useSafeAreaInsets} from "react-native-safe-area-context";

/**
 * Renders the settings screen and manages all local settings UI state.
 *
 * This component includes theme selection, session display controls,
 * cleanup actions for older stored data, and debug tools for adding
 * mock sessions and incidents to the local database.
 *
 * @returns The settings screen UI.
 *
 */

export default function SettingsPage() {
    const {theme} = useTheme();
    const router = useRouter();
    const {deviceMode, setDeviceMode, desiredImagesPerEvent, setImagesPerEvent} = useDevice();
    const [isClearingTestData, setIsClearingTestData] = useState(false);
    const [isSwitchingDevice, setIsSwitchingDevice] = useState(false);
    const [isGeneratingMockData, setIsGeneratingMockData] = useState(false);
    const [isUploadingSession, setIsUploadingSession] = useState(false);
    const [isUploadingIncident, setIsUploadingIncident] = useState(false);
    const [serverUserId, setServerUserId] = useState("");
    const [deviceEventId, setDeviceEventId] = useState("");
    const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
    const [uploadIncidentChoices, setUploadIncidentChoices] = useState<{id: string; sessionId: string}[]>([]);
    const [showIncidentChoices, setShowIncidentChoices] = useState(false);
    const [mockProgress, setMockProgress] = useState("");
    const mockGenerationInProgress = useRef(false);
    const [isUpdatingImagesPerEvent, setIsUpdatingImagesPerEvent,] = useState(false);
    const insets = useSafeAreaInsets();
    const {permission, isLoading, updatePermission} = useUserUploadPermissions();


    /**
     * Available age thresholds for bulk deleting older stored data.
     */
    const deleteOlderThanOptions = [
        "3 Months",
        "6 Months",
        "1 year",
    ];

    const [deleteOlderThanIndex, setDeleteOlderThanIndex] = useState(0);

    /**
     * Available page size options for the session history screen.
     */
    const dataOptions = [
        "10",
        "25",
        "50",
        "100",
        "All",
    ];

    const [dataIndex, setDataIndex] = useState(0);

    /**
     * Moves the session display selector to the previous option.
     */
    const handlePrevOption = () => {
        if (dataIndex > 0) {
            setDataIndex(dataIndex - 1);
        }
    };

    /**
     * Moves the session display selector to the next option.
     */
    const handleNextOption = () => {
        if (dataIndex < dataOptions.length - 1) {
            setDataIndex(dataIndex + 1);
        }
    };

    /**
     * Moves the delete-age selector to the previous option.
     */
    const handlePrevDeleteOlderThan = () => {
        if (deleteOlderThanIndex > 0) {
            setDeleteOlderThanIndex(deleteOlderThanIndex - 1);
        }
    };

    /**
     * Moves the delete-age selector to the next option.
     */
    const handleNextDeleteOlderThan = () => {
        if (deleteOlderThanIndex < deleteOlderThanOptions.length - 1) {
            setDeleteOlderThanIndex(deleteOlderThanIndex + 1);
        }
    };

    /**
     * Change the user's prefered number of images per event.
     */
    async function updateImagesPerEvent(newCount: number): Promise<void> {
        try {
            setIsUpdatingImagesPerEvent(true);
            await setImagesPerEvent(newCount);
        } catch (error) {
            console.error("Settings: failed to update images per event", error);
            Alert.alert("Settings Error", error instanceof Error ? error.message : String(error));
        } finally {
            setIsUpdatingImagesPerEvent(false);
        }
    }

    /**
     * Builds the cutoff date used for deleting older data.
     *
     * The returned date is based on the currently selected delete-age option.
     *
     * @returns A Date representing the oldest time to keep.
     */
    function getCutoffDate(): Date {
        const cutoff = new Date();

        switch (deleteOlderThanOptions[deleteOlderThanIndex]) {
            case "3 Months":
                cutoff.setMonth(cutoff.getMonth() - 3);
                break;
            case "6 Months":
                cutoff.setMonth(cutoff.getMonth() - 6);
                break;
            case "1 year":
                cutoff.setFullYear(cutoff.getFullYear() - 1);
                break;
            default:
                cutoff.setMonth(cutoff.getMonth() - 3);
                break;
        }

        return cutoff;
    }

    /**
     * Prompts the user to confirm bulk deletion of stored data
     * older than the selected age threshold.
     *
     * If confirmed, matching sessions and related incidents are deleted.
     */
    const handleDeleteOldData = async () => {
        const selectedOption = deleteOlderThanOptions[deleteOlderThanIndex];

        Alert.alert(
            "Delete Old Data",
            `Are you sure you want to delete all sessions and incidents older than ${selectedOption}? This cannot be undone.`,
            [
                {
                    text: "Cancel",
                    style: "cancel",
                },
                {
                    text: "Delete",
                    style: "destructive",
                    onPress: async () => {
                        if (mockGenerationInProgress.current) {
                            return;
                        }

                        try {
                            const cutoff = getCutoffDate();
                            await deleteSessionsOlderThan(cutoff.toISOString());

                            // Keep the rest of your existing code here.

                            const sessions = await getAllSessions();
                            console.log("Remaining sessions:", sessions);

                            Alert.alert(
                                "Success",
                                `All data older than ${selectedOption} has been deleted.`
                            );
                        } catch (error) {
                            console.error("Failed to delete old data", error);
                            Alert.alert(
                                "Error",
                                "Could not delete old data."
                            );
                        }
                    },
                },
            ]
        );
    };

    /**
     * Creates 1 or more persistent randomized mock session data set.
     *
     * Generation details live outside the UI so they can be
     * reused and tested independently.
     */
    const handleAddMockIncident = async (count: 1 | 10 = 1) => {
        if (mockGenerationInProgress.current || isClearingTestData) {
            return;
        }

        mockGenerationInProgress.current = true;
        setIsGeneratingMockData(true);
        setMockProgress(`Generating sessions: 0 of ${count}`);

        let completed = 0;
        let incidentCount = 0;

        try {
            for (let index = 0; index < count; index += 1) {
                const mockData = await generateMockSessionData(
                    sqliteMockDataPersistence,
                );

                completed += 1;
                incidentCount += mockData.incidents.length;
                setMockProgress(`Generating sessions: ${completed} of ${count}`);
            }

            const sessions = await getAllSessions();

            console.log("Sessions:", sessions);

            Alert.alert(
                "Success",
                `${completed} mock ${completed === 1 ? "session" : "sessions"} added with ${incidentCount} incidents`,
            );
        } catch (error) {
            console.error("Failed to add mock data", error);

            Alert.alert(
                "Mock data generation stopped",
                `${completed} of ${count} sessions completed. The last attempted session may be partially saved. Review Ride Sessions before trying again.`,
            );
        } finally {
            mockGenerationInProgress.current = false;
            setIsGeneratingMockData(false);
            setMockProgress("");
        }
    };
    /**
     * Lists saved incidents so a test upload can use a deliberate selection.
     */
    const handleChooseIncident = async () => {
        try {
            const sessions = await getSessionHistoryData();
            const choices = sessions.flatMap(session =>
                (session.incidents ?? []).map((incident: {id: string}) => ({
                    id: incident.id,
                    sessionId: session.id,
                }))
            );
            setUploadIncidentChoices(choices);
            setShowIncidentChoices(true);
            if (choices.length === 0) {
                Alert.alert("No Incidents", "Create or record an incident first.");
            }
        } catch (error) {
            Alert.alert("Load Failed", error instanceof Error ? error.message : String(error));
        }
    };

    /**
     * Sends one selected incident using the server's Protobuf protocol.
     * The device event ID must come from the physical device in production.
     */
    const handleUploadIncident = async () => {
        if (isUploadingIncident) return;
        if (!selectedIncidentId) {
            Alert.alert("Select Incident", "Choose an incident to upload.");
            return;
        }
        if (!serverUserId.trim()) {
            Alert.alert("User ID Required", "Enter a valid server user ID.");
            return;
        }
        const eventId = Number(deviceEventId.trim());
        if (!/^\d+$/.test(deviceEventId.trim()) || !Number.isSafeInteger(eventId) || eventId > 0xffffffff) {
            Alert.alert("Invalid Event ID", "Enter the numeric event ID supplied by the IBDC device (uint32).");
            return;
        }

        setIsUploadingIncident(true);
        try {
            const result = await uploadIncidentById(selectedIncidentId, {
                userId: serverUserId,
                deviceEventId: eventId,
            });
            Alert.alert(
                "Incident Uploaded",
                `Local incident: ${result.localIncidentId}\nServer incident: ${result.serverIncidentId}\n${result.message}`
            );
        } catch (error) {
            console.error("TCP incident upload failed:", error);
            Alert.alert("Upload Failed", error instanceof Error ? error.message : String(error));
        } finally {
            setIsUploadingIncident(false);
        }
    };

    const handleTestServerUpload = async () => {
        if (isUploadingSession) return;
        if (isLoading) {
            Alert.alert("Please Wait", "Upload permission is still loading.");
            return;
        }
        if (!permission.permission) {
            Alert.alert("Upload Permission Required", "Enable upload permission before uploading a session.");
            return;
        }

        setIsUploadingSession(true);
        try {
            const sessions = await getSessionHistoryData();
            if (sessions.length === 0) {
                Alert.alert("No Sessions", "No sessions available to upload.");
                return;
            }

            const endpoint = Platform.OS === "android"
                ? "http://10.0.2.2:3000/upload"
                : "http://localhost:3000/upload";
            const result = await uploadSession(sessions[0], {
                endpoint,
                adapter: new DefaultServerUploadAdapter(),
            });

            Alert.alert("Upload Successful", `Session ${result.sessionId} uploaded successfully.`);
        } catch (error) {
            console.error("Server upload failed:", error);
            Alert.alert("Upload Failed", error instanceof Error ? error.message : String(error));
        } finally {
            setIsUploadingSession(false);
        }
    };

    const handleClearTestRideData = () => {
        Alert.alert("Clear Test Ride Data?",
            "This will permenetly delete every ride session, incident, and saved incident photo. App settings and paired decices will not be chnaged.",
            [
                {
                    text: "Cancel",
                    style: "cancel",
                },
                {
                    text: "Clear All Data",
                    style: "destructive",
                    onPress: async () => {
                        if (mockGenerationInProgress.current) {
                            return;
                        }

                        try {
                            setIsClearingTestData(true);
                            await deleteAllSessions();

                            // Keep the rest of your existing code here.
                            Alert.alert("Test Data Cleared", "All ride test data has been deleted.");
                        } catch (error) {
                            console.error("Failed to clear test ride data", error);
                            Alert.alert("Error", "Could not clear the ride test data. :(");
                        } finally {
                            setIsClearingTestData(false);
                        }
                    },
                },
            ]
        );
    };

    function renderPermissionsToggle () {
        return permission === undefined ? null:(
            <View style={[
                styles.retentionSection,
                {
                    backgroundColor: theme.colors.background,
                    borderColor: theme.colors.border,
                    borderRadius: theme.radii.md,
                },
            ]}>
                <View style={styles.settingsToggle}>
            <Switch
                style={{flexDirection: 'row'}}
                value = {permission.permission}
                thumbColor={theme.colors.primary}
            onValueChange={async () => {
                await updatePermission();
                //console.log("Current permission after update: ", permission.permission + "\n");
            }}>
            </Switch>
                <Text style={[styles.settingLabel, {color: theme.colors.text}]}>
                    Upload Permission: {permission.permission.toString().toUpperCase()}
                </Text>
                </View>
                <Text style={{color: theme.colors.textSecondary, marginBottom: 16}}>
                    Permits incident information uploads to the a data analytic server.
                </Text>

        </View>
        )
    }

    return (
        <View
            style={[
                styles.container,
                {
                    backgroundColor: theme.colors.background,
                    paddingLeft: 24 + insets.left,
                    paddingRight: 24 + insets.right,
                },
            ]}
        >
            <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={[
                    styles.scrollContent,
                    {paddingBottom: insets.bottom + 24},
                ]}
            >

                <Text style={[styles.title, {color: theme.colors.text}]}>SETTINGS</Text>
                <Text style={[
                    styles.sectionLabel,
                    styles.firstSectionLabel,
                    {color: theme.colors.text},
                ]}>
                    DEVICE SETTINGS
                </Text>

                <View style={[
                    styles.retentionSection,
                    {
                        backgroundColor: theme.colors.background,
                        borderColor: theme.colors.border,
                        borderRadius: theme.radii.md,
                    },
                ]}>
                    <Text style={[styles.retentionLabel, {color: theme.colors.text,}]}>
                        Images Per Event
                    </Text>
                    <View style={styles.retentionSelector}>
                        <TouchableOpacity
                            onPress={() =>
                                void updateImagesPerEvent(desiredImagesPerEvent - 1)
                            }
                            disabled={desiredImagesPerEvent <= 1 || isUpdatingImagesPerEvent}
                            style={styles.arrowButton}>
                            <Text
                                style={[styles.arrowText, {color: desiredImagesPerEvent <= 1 || isUpdatingImagesPerEvent ? theme.colors.textSecondary : theme.colors.text,},]}>
                                {"\u25c0"}
                            </Text>
                        </TouchableOpacity>
                        <Text style={[styles.retentionValue, {color: theme.colors.text,},]}>
                            {desiredImagesPerEvent}
                        </Text>
                        <TouchableOpacity
                            onPress={() =>
                                void updateImagesPerEvent(desiredImagesPerEvent + 1)
                            }
                            disabled={isUpdatingImagesPerEvent}
                            style={styles.arrowButton}>
                            <Text
                                style={[styles.arrowText, {color: isUpdatingImagesPerEvent ? theme.colors.textSecondary : theme.colors.text,}]}>
                                {"\u25B6"}
                            </Text>
                        </TouchableOpacity>
                    </View>
                    <Text style={[styles.settingDescription, {color: theme.colors.textSecondary,},]}>
                        Number of photos the IBDC device captures for each incident.
                    </Text>
                </View>

                {/* Theme picker */}
                <Text style={[styles.sectionLabel, {color: theme.colors.text}]}>APPEARANCE</Text>
                <ThemePicker/>

                <Text style={[styles.sectionLabel, {color: theme.colors.text}]}>
                    GETTING STARTED
                </Text>
                <View style={[
                    styles.retentionSection,
                    {
                        backgroundColor: theme.colors.background,
                        borderColor: theme.colors.border,
                        borderRadius: theme.radii.md,
                    },
                ]}>
                    <Text style={[styles.retentionLabel, {color: theme.colors.text}]}>
                        App Tutorial
                    </Text>
                    <Text style={[styles.settingDescription, {color: theme.colors.textSecondary}]}>
                        Review how to connect, find incidents, and export reports.
                    </Text>
                    <TouchableOpacity
                        style={[
                            styles.addMockButton,
                            {
                                backgroundColor: theme.colors.primary,
                                borderRadius: theme.radii.md,
                            },
                        ]}
                        onPress={() => router.push("/Tutorial")}
                    >
                        <Text style={[
                            styles.actionButtonText,
                            {color: theme.colors.primaryForeground},
                        ]}>
                            Replay Tutorial
                        </Text>
                    </TouchableOpacity>
                </View>

                <View style={[
                    styles.retentionSection,
                    {
                        backgroundColor: theme.colors.background,
                        borderColor: theme.colors.border,
                        borderRadius: theme.radii.md,
                    },
                ]}>
                    <Text style={[styles.retentionLabel, {color: theme.colors.text}]}>Sessions Displayed Per Page</Text>

                    <View style={styles.retentionSelector}>
                        <TouchableOpacity
                            onPress={handlePrevOption}
                            disabled={dataIndex === 0}
                            style={styles.arrowButton}>
                            <Text
                                style={[
                                    styles.arrowText,
                                    {color: theme.colors.text},
                                    dataIndex === 0 && {opacity: 0.3},
                                ]}>
                                {"\u25C0"}
                            </Text>
                        </TouchableOpacity>

                        <Text style={[styles.retentionValue, {color: theme.colors.text}]}>
                            {dataOptions[dataIndex]}
                        </Text>

                        <TouchableOpacity
                            onPress={handleNextOption}
                            disabled={dataIndex === dataOptions.length - 1}
                            style={styles.arrowButton}>
                            <Text
                                style={[
                                    styles.arrowText, {color: theme.colors.text},
                                    dataIndex === dataOptions.length - 1 && {opacity: 0.3}]}>
                                {"\u25B6"}
                            </Text>
                        </TouchableOpacity>
                    </View>
                </View>

                <View style={[
                    styles.retentionSection,
                    {
                        backgroundColor: theme.colors.background,
                        borderColor: theme.colors.border,
                        borderRadius: theme.radii.md,
                    },
                ]}>
                    <Text style={[styles.retentionLabel, {color: theme.colors.text}]}>
                        Delete Data Older Than
                    </Text>

                    <View style={styles.retentionSelector}>
                        <TouchableOpacity
                            onPress={handlePrevDeleteOlderThan}
                            disabled={deleteOlderThanIndex === 0}
                            style={styles.arrowButton}>

                            <Text
                                style={[
                                    styles.arrowText,
                                    {color: theme.colors.text},
                                    deleteOlderThanIndex === 0 && {opacity: 0.3},
                                ]}>
                                {"\u25C0"}
                            </Text>
                        </TouchableOpacity>

                        <Text style={[styles.retentionValue, {color: theme.colors.text}]}>
                            {deleteOlderThanOptions[deleteOlderThanIndex]}
                        </Text>

                        <TouchableOpacity
                            onPress={handleNextDeleteOlderThan}
                            disabled={deleteOlderThanIndex === deleteOlderThanOptions.length - 1}
                            style={styles.arrowButton}>

                            <Text
                                style={[
                                    styles.arrowText,
                                    {color: theme.colors.text},
                                    deleteOlderThanIndex === deleteOlderThanOptions.length - 1 &&
                                    {opacity: 0.3},
                                ]}>
                                {"\u25B6"}
                            </Text>
                        </TouchableOpacity>
                    </View>

                    <TouchableOpacity
                        style={[
                            styles.deleteOldDataButton,
                            {backgroundColor: theme.colors.danger, borderRadius: theme.radii.md},
                        ]}
                        onPress={handleDeleteOldData}>

                        <Text
                            style={[
                                styles.actionButtonText,
                                {color: theme.colors.primaryForeground},
                            ]}>
                            Delete Old Data
                        </Text>
                    </TouchableOpacity>
                </View>
                {renderPermissionsToggle()}

                <View style={[
                    styles.debugSection,
                    {
                        backgroundColor: theme.colors.background,
                        borderColor: theme.colors.border,
                        borderRadius: theme.radii.md,
                    },
                ]}>
                    <Text style={[styles.inBoxSectionLabel, {color: theme.colors.text}]}>DEBUG FEATURES</Text>
                    <Text style={[styles.sectionLabel, styles.firstSectionLabel, {color: theme.colors.text}]}>DEVICE
                        SOURCE</Text>
                    <View style={[
                        styles.retentionSection,
                        {
                            backgroundColor: theme.colors.background,
                            borderColor: theme.colors.border,
                            borderRadius: theme.radii.md,
                        },
                    ]}>
                        <View style={styles.settingsToggle}>
                            <Switch
                                value={deviceMode === 'real'}
                                disabled={isSwitchingDevice}
                                onValueChange={async enabled => {
                                    setIsSwitchingDevice(true);
                                    try {
                                        await setDeviceMode(enabled ? 'real' : 'mock');
                                    } catch (error) {
                                        const message =
                                            error instanceof Error && error.message.includes("createClient")
                                                ? "Real BLE requires a development Build. Expo Go cannot run react-native-ble-plx."
                                                : error instanceof Error
                                                    ? error.message
                                                    : String(error);
                                        Alert.alert('Device switch failed', message);
                                    } finally {
                                        setIsSwitchingDevice(false);
                                    }
                                }}
                                thumbColor={theme.colors.primary}
                            />
                            <Text style={[styles.settingLabel, {color: theme.colors.text}]}>
                                {deviceMode === 'real' ? 'Real IBDC device' : 'Simulated IBDC device'}</Text>
                        </View>
                        <Text style={{color: theme.colors.textSecondary, marginBottom: 16}}>
                            Switching disconnects the current device. Scan again on Pair Device.
                        </Text>
                    </View>
                    <Text style={[styles.sectionLabel, {color: theme.colors.text}]}>
                        SESSION UPLOAD (HTTP TEST)
                    </Text>
                    <Text style={[styles.settingDescription, {color: theme.colors.textSecondary}]}>
                        Uploads the most recent session and its selected incident images to the local test server.
                    </Text>
                    <TouchableOpacity
                        style={[styles.addMockButton, {
                            backgroundColor: theme.colors.primary,
                            borderRadius: theme.radii.md,
                            opacity: isUploadingSession || isLoading || !permission.permission ? 0.6 : 1,
                        }]}
                        onPress={() => void handleTestServerUpload()}
                        disabled={isUploadingSession || isLoading || !permission.permission}
                    >
                        <Text style={[styles.actionButtonText, {color: theme.colors.primaryForeground}]}>
                            {isUploadingSession ? "Uploading Session..." : "Test Server Upload"}
                        </Text>
                    </TouchableOpacity>
                    <Text style={[styles.settingDescription, {color: theme.colors.textSecondary}]}>
                        TCP Server: {TCP_CONFIG.host}:{TCP_CONFIG.port}
                    </Text>
                    <Text style={[styles.sectionLabel, {color: theme.colors.text}]}>TCP INCIDENT UPLOAD (TEST)</Text>
                    <Text style={[styles.settingDescription, {color: theme.colors.textSecondary}]}>
                        Use a valid server user ID and the numeric device event ID. Do not reuse a previously uploaded event ID.
                    </Text>
                    <TextInput
                        style={[styles.uploadInput, {color: theme.colors.text, borderColor: theme.colors.border}]}
                        placeholder="Server user ID"
                        placeholderTextColor={theme.colors.textSecondary}
                        value={serverUserId}
                        onChangeText={setServerUserId}
                        autoCapitalize="none"
                        autoCorrect={false}
                    />
                    <TextInput
                        style={[styles.uploadInput, {color: theme.colors.text, borderColor: theme.colors.border}]}
                        placeholder="Device event ID (numeric)"
                        placeholderTextColor={theme.colors.textSecondary}
                        value={deviceEventId}
                        onChangeText={setDeviceEventId}
                        keyboardType="number-pad"
                    />
                    <TouchableOpacity
                        style={[styles.addMockButton, {backgroundColor: theme.colors.primary, borderRadius: theme.radii.md}]}
                        onPress={() => void handleChooseIncident()}
                        disabled={isUploadingIncident}
                    >
                        <Text style={[styles.actionButtonText, {color: theme.colors.primaryForeground}]}>Choose Incident</Text>
                    </TouchableOpacity>
                    {showIncidentChoices && uploadIncidentChoices.map(incident => (
                        <TouchableOpacity
                            key={incident.id}
                            style={{paddingVertical: 8}}
                            onPress={() => {
                                setSelectedIncidentId(incident.id);
                                setShowIncidentChoices(false);
                            }}
                        >
                            <Text style={{color: theme.colors.text}}>
                                {incident.id} (session {incident.sessionId})
                            </Text>
                        </TouchableOpacity>
                    ))}
                    <Text style={[styles.settingDescription, {color: theme.colors.textSecondary}]}>
                        Selected: {selectedIncidentId ?? "None"}
                    </Text>
                    <TouchableOpacity
                        style={[styles.addMockButton, {
                            backgroundColor: theme.colors.primary,
                            borderRadius: theme.radii.md,
                            opacity: isUploadingIncident ? 0.6 : 1,
                        }]}
                        onPress={() => void handleUploadIncident()}
                        disabled={isUploadingIncident}
                    >
                        <Text style={[styles.actionButtonText, {color: theme.colors.primaryForeground}]}>
                            {isUploadingIncident ? "Uploading Incident..." : "Upload Selected Incident (TCP)"}
                        </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[
                            styles.addMockButton,
                            {
                                backgroundColor: theme.colors.primary,
                                borderRadius: theme.radii.md,
                            },
                        ]}
                        onPress={() => void handleAddMockIncident(1)}
                        disabled={isGeneratingMockData || isClearingTestData}
                    >
                        <Text style={[
                            styles.actionButtonText,
                            {color: theme.colors.primaryForeground},
                        ]}>
                            Add 1 Random Mock Incident
                        </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[
                            styles.addMockButton,
                            {
                                backgroundColor: theme.colors.primary,
                                borderRadius: theme.radii.md,
                                opacity: isGeneratingMockData || isClearingTestData ? 0.6 : 1,
                            },
                        ]}
                        onPress={() => void handleAddMockIncident(10)}
                        disabled={isGeneratingMockData || isClearingTestData}>

                        <Text style={[
                            styles.actionButtonText,
                            {color: theme.colors.primaryForeground},
                        ]}>
                            Add 10 Random Mock Incidents
                        </Text>
                    </TouchableOpacity>

                    {isGeneratingMockData && (
                        <Text
                            accessibilityLiveRegion="polite"
                            style={{
                                color: theme.colors.textSecondary,
                                marginTop: 12,
                            }}>
                            {mockProgress}
                        </Text>
                    )}

                    <TouchableOpacity
                        style={[
                            styles.wipeButton,
                            {
                                backgroundColor: theme.colors.danger,
                                borderRadius: theme.radii.md,
                                opacity: isGeneratingMockData || isClearingTestData ? 0.6 : 1,
                            },
                        ]}
                        onPress={handleClearTestRideData}
                        disabled={isGeneratingMockData || isClearingTestData}
                    >
                        <Text style={[
                            styles.actionButtonText,
                            {color: theme.colors.primaryForeground},
                        ]}>
                            {isClearingTestData
                                ? "Clearing Test Data..."
                                : "Clear Test Ride Data (DEV TOOL)"}
                        </Text>
                    </TouchableOpacity>
                </View>
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    uploadInput: {
        borderWidth: 1,
        borderRadius: 8,
        paddingHorizontal: 12,
        paddingVertical: 12,
        marginTop: 12,
        fontSize: 16,
    },
    scrollContent: {
        flexGrow: 1,
        paddingTop: 16,
        paddingBottom: 24,
    },
    settingDescription: {
        marginTop: 8,
        textAlign: "center",
        fontSize: 14,
    },
    container: {
        flex: 1,
        paddingHorizontal: 24,
    },
    sectionLabel: {
        fontSize: 11,
        fontWeight: "600",
        letterSpacing: 1.2,
        marginBottom: 8,
        marginTop: 24,
        paddingHorizontal: 4,
    },
    firstSectionLabel: {
        marginTop: 0,
    },
    inBoxSectionLabel: {
        fontSize: 11,
        fontWeight: "600",
        letterSpacing: 1.2,
        paddingHorizontal: 4,
    },
    title: {
        fontSize: 24,
        fontWeight: "bold",
        textAlign: "center",
        marginBottom: 12,
        color: "#333333",
    },
    settingsToggle: {
        flexDirection: "row",
        alignItems: "center",
        marginBottom: 12,
    },
    settingLabel: {
        marginLeft: 16,
        fontSize: 18,
        flexShrink: 1,
    },
    retentionSection: {
        padding: 16,
        marginTop: 8,
        borderWidth: 1,
        borderRadius: 8,
    },
    retentionLabel: {
        fontSize: 18,
        marginBottom: 12,
    },
    retentionSelector: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
    },
    arrowButton: {
        paddingHorizontal: 16,
        paddingVertical: 8,
        minWidth: 48,
        minHeight: 48,
        alignItems: "center",
        justifyContent: "center",
    },
    arrowText: {
        fontSize: 24,
        fontWeight: "bold",
    },
    retentionValue: {
        flex: 1,
        minWidth: 60,
        textAlign: "center",
        fontSize: 18,
    },
    deleteOldDataButton: {
        marginTop: 16,
        paddingVertical: 14,
        borderRadius: 8,
        alignItems: "center",
    },
    addMockButton: {
        marginTop: 16,
        marginBottom: 0,
        paddingVertical: 14,
        borderRadius: 8,
        alignItems: "center",
    },
    wipeButton: {
        marginTop: 16,
        paddingVertical: 14,
        borderRadius: 8,
        alignItems: "center",
    },
    actionButtonText: {
        color: "#ffffff",
        fontSize: 16,
        fontWeight: "bold",
    },
    debugSection: {
        padding: 16,
        marginTop: 24,
        borderWidth: 1,
        borderRadius: 8,
    },
});