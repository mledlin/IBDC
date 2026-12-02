/**
 * Photo selection screen for an incident.
 *
 * This screen shows a horizontally scrollable list of available images
 * and lets the user choose which photo should be saved as the incident's
 * best image.
 */

import {router, useLocalSearchParams} from "expo-router";
import {useEffect, useState} from "react";
import {getIncidentImagesByIncidentId, getMockImageSource, createIncidentImage} from "@/database/ImageDao";
import {updateIncidentBestImage, getIncidentById} from "@/database/IncidentDao";
import {Text, View, StyleSheet, FlatList, TouchableOpacity, Image, Dimensions, ImageSourcePropType, Alert} from "react-native";
import {useTheme} from "@/context/ThemeContext";
import {Ionicons} from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { Directory, File, Paths } from "expo-file-system";

const {width} = Dimensions.get("window");
const CARD_WIDTH = width * 0.78;
const SIDE_SPACING = 16;
const Item_SPACING = 12;
const SNAP_INTERVAL = CARD_WIDTH + SIDE_SPACING;

type PhotoItem = {
    id: string;
    title: string;
    image: ImageSourcePropType;
}
/**
 * Renders the image selector for a specific incident.
 *
 * The incident ID is read from the route parameters.
 * When the user selects a photo, the database is updated
 * so that photo becomes the incident's chosen image,
 * then the screen returns to the previous page.
 *
 * @returns The choose-photo screen UI.
 */
export default function ChoosePhoto() {
    const {incident_id} = useLocalSearchParams();
    const {theme} = useTheme();

//mock data filling in for database
    const [photoList, setPhotoList] = useState<PhotoItem[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        let isActive = true;

        async function loadPhotos() {
            if (typeof incident_id !== 'string') {
                if (isActive) {
                    setPhotoList([]);
                    setIsLoading(false);
                }
                return;
            }
            try {
                setIsLoading(true);
                const images: any[] = await getIncidentImagesByIncidentId(incident_id);
                const mappedImages: PhotoItem[] = images.filter((image) =>
                    image.id != null && typeof image.file_path === "string" && image.file_path.length > 0)
                    .map((image, index) => ({
                        id: String(image.id),
                        title: `Photo ${index + 1}`,
                        image: getMockImageSource(image.file_path) ?? {uri: image.file_path},
                    }));
                if (isActive) {
                    setPhotoList(mappedImages);
                    setIsLoading(false);
                }
            } catch (error) {
                console.error("failed to load incident images", error);
                if (isActive) {
                    setIsLoading(false);
                }
            }
        }

        void loadPhotos();
        return () => {
            isActive = false;
        };
    }, [incident_id]);

    /**
     * Updates the incident's selected best image in the database.
     *
     * If the route parameter is not a valid string, the update is skipped.
     * After a successful update, the screen goes back.
     *
     * @param photoId The id of the photo chosen by the user.
     */
    async function handleSelectPhoto(photoId: string) {
        try {
            if (typeof incident_id !== "string") {
                return;
            }
            await updateIncidentBestImage(incident_id, photoId);

            console.log("Selected Photo:", photoId);
            router.back();
        } catch (error) {
            console.error("Failed to update best image", error);

        }
    }

    /** 
    * Open photo library and save selection to incident.
    */
    async function handleChooseFromGallery() {
        if (typeof incident_id !== "string") {
            return;
        }

        let imageId: string | null = null;
        let destinationUri: string | null = null;

        try {
            const result = await ImagePicker.launchImageLibraryAsync({
                mediaTypes: ["images"],
                allowsEditing: false,
                quality: 1,
            });

            if (result.canceled || !result.assets.length) {
                return;
            }

            const selectedImage = result.assets[0];
            imageId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

            const imageDirectory = new Directory(Paths.document, "incident_images");
            imageDirectory.create({
                intermediates: true,
                idempotent: true,
            });

            const extension =
                selectedImage.mimeType === "image/png" ? "png" :
                selectedImage.mimeType === "image/heic" ? "heic" :
                selectedImage.mimeType === "image/heif" ? "heif" :
                selectedImage.mimeType === "image/webp" ? "webp" :
                "jpg";

            const sourceFile = new File(selectedImage.uri);
            const destinationFile = new File(imageDirectory, `${imageId}.${extension}`);
            sourceFile.copy(destinationFile);
            destinationUri = destinationFile.uri;

            await createIncidentImage(
                imageId,
                incident_id,
                destinationUri,
                null,
                "gallery"
            );

            await updateIncidentBestImage(incident_id, imageId);
        } catch (error) {
            console.error("Gallery image selection/save error:", error);

            // An SQLite update can report an error after committing. Check
            // the persisted best-image ID before telling the user it failed.
            if (imageId !== null) {
                try {
                    const incident = await getIncidentById(incident_id) as
                        {best_image_id?: string | null} | null;
                    if (incident?.best_image_id === imageId) {
                        console.log("Gallery image was saved despite an update error:", destinationUri);
                        router.back();
                        return;
                    }
                } catch (verificationError) {
                    console.error("Could not verify saved gallery image:", verificationError);
                }
            }

            Alert.alert("Image Selection Failed", "Unable To Save Image");
            return;
        }

        console.log("Gallery Image Saved To:", destinationUri);
        // Navigation is not part of the save operation. A routing error
        // should not be presented as a failed database write.
        router.back();
    }

    return (
        <View style={[styles.container, {backgroundColor: theme.colors.background},]}>
            <View
                style={[styles.headerCard, {backgroundColor: theme.colors.surface, borderColor: theme.colors.border},]}>
                <Text style={[styles.eyebrow, {color: theme.colors.surfaceText}]}>Incident: License Plate</Text>
                <Text style={[styles.title, {color: theme.colors.surfaceText}]}>Choose the best Photo</Text>
                <Text style={[styles.subtitle, {color: theme.colors.surfaceText}]}>Swipe through the available Images
                    and tap the one you want to keep.</Text>
            </View>
            <FlatList
                data={photoList}
                keyExtractor={(item) => item.id}
                horizontal
                showsHorizontalScrollIndicator={false}
                snapToAlignment="start"
                snapToInterval={SNAP_INTERVAL}
                decelerationRate="fast"
                contentContainerStyle={styles.list}
                ItemSeparatorComponent={() => <View style={{width: Item_SPACING}}/>}
                renderItem={({item, index}) => (
                    <TouchableOpacity
                        style={[
                            styles.card,
                            {
                                width: CARD_WIDTH,
                                backgroundColor: theme.colors.surface,
                                borderColor: theme.colors.border,
                            },]}
                        onPress={() => {
                            void handleSelectPhoto(item.id)
                        }}
                        activeOpacity={0.92}>
                        <View style={styles.imageWrap}>
                            <Image
                                source={item.image}
                                style={styles.image}
                                resizeMode="cover"/>
                            <View style={[styles.photoCountBadge, {backgroundColor: theme.colors.surfaceText},]}>
                                <Text style={[styles.photoCountText, {color: theme.colors.primaryForeground},]}>
                                    {index + 1} / {photoList.length}
                                </Text>
                            </View>
                        </View>
                        <View style={[styles.cardFooter, {
                            backgroundColor: theme.colors.surface,
                            borderTopColor: theme.colors.border,
                        },]}>
                            <View>
                                <Text
                                    style={[styles.itemTitle, {color: theme.colors.surfaceText}]}> {item.title} </Text>
                                <Text style={[styles.itemSubtitle, {color: theme.colors.surfaceText},]}> Tap to use this
                                    image </Text>
                            </View>
                            <View style={[styles.pickBadge, {backgroundColor: theme.colors.surfaceText},]}>
                                <Ionicons name="checkmark-outline" size={16} color={theme.colors.primaryForeground}/>
                                <Text
                                    style={[styles.pickBadgeText, {color: theme.colors.primaryForeground},]}> Select </Text>
                            </View>
                        </View>
                    </TouchableOpacity>
                )}
            />

            <TouchableOpacity
                style={[styles.galleryButton, { backgroundColor: theme.colors.primary }]}
                onPress={() => void handleChooseFromGallery()}
                activeOpacity={0.85}>
                <Ionicons name="images-outline" size={20} color={theme.colors.primaryForeground}/>
                <Text style={[styles.galleryButtonText, { color: theme.colors.primaryForeground }]}>
                    Choose From Gallery
                </Text>
            </TouchableOpacity>

            <View style={styles.hintRow}>
                <Ionicons
                    name="swap-horizontal-outline"
                    size={16}
                    color={theme.colors.text}
                />
                <Text style={[styles.hintText, {color: theme.colors.text}]}>
                    Swipe to see more photos
                </Text>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        paddingTop: 28,
    },
    headerCard: {
        marginHorizontal: 16,
        marginBottom: 18,
        borderWidth: 1,
        borderRadius: 24,
        paddingHorizontal: 18,
        paddingVertical: 18,
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 10,
        shadowOffset: {width: 0, height: 4},
        elevation: 4,
    },
    eyebrow: {
        fontSize: 13,
        fontWeight: "600",
        marginBottom: 4,
    },
    title: {
        fontSize: 28,
        fontWeight: "800",
        textAlign: "center",
        marginBottom: 4,
    },
    subtitle: {
        fontSize: 14,
        lineHeight: 20,
        textAlign: "center",
    },
    list: {
        paddingLeft: SIDE_SPACING,
        paddingRight: SIDE_SPACING,
        paddingBottom: 18,
    },
    itemText: {
        fontSize: 18,
        color: "black",
    },
    itemTitle: {
        fontSize: 17,
        fontWeight: "700",
        marginBottom: 2,
    },
    itemSubtitle: {
        fontSize: 13,
        fontWeight: "500",
    },
    card: {
        borderWidth: 1,
        borderRadius: 24,
        overflow: "hidden",
        shadowColor: "#000",
        shadowOpacity: 0.08,
        shadowOffset: {width: 0, height: 4},
        shadowRadius: 10,
        elevation: 5,
    },
    image: {
        width: "100%",
        height: 360,
    },
    imageWrap: {
        position: "relative",
    },
    photoCountBadge: {
        position: "absolute",
        top: 12,
        right: 12,
        borderRadius: 999,
        paddingHorizontal: 10,
        paddingVertical: 6,
    },
    photoCountText: {
        fontSize: 12,
        fontWeight: "700",
    },
    cardFooter: {
        borderTopWidth: 1,
        paddingHorizontal: 14,
        paddingVertical: 12,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
    },
    photocountBadge: {
        position: "absolute",
        top: 12,
        right: 12,
        borderRadius: 999,
        paddingHorizontal: 10,
        paddingVertical: 6,
    },
    ItemTitle: {
        fontSize: 17,
        fontWeight: "700",
        marginBottom: 2,
    },
    pickBadge: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        borderRadius: 999,
        paddingVertical: 8,
        paddingHorizontal: 12,
    },
    pickBadgeText: {
        fontSize: 13,
        fontWeight: "700",
    },
    galleryButton: {
        marginHorizontal: 16,
        marginTop: 8,
        marginBottom: 12,
        paddingVertical: 16,
        borderRadius: 14,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
    },
    galleryButtonText: {
        fontSize: 15,
        fontWeight: "700",
    },
    hintRow: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        marginTop: 4,
    },
    hintText: {
        fontSize: 13,
        fontWeight: "500",
    },
});
  