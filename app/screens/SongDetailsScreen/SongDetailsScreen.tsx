// app/screens/SongDetailsScreen/SongDetailsScreen.tsx

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  TextInput,
  Alert,
  FlatList,
  TouchableWithoutFeedback,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  ScrollView,
  Linking,
} from "react-native";
import { Audio } from "../../util/audio";
import { Ionicons } from "@expo/vector-icons";
import { COLORS, FONTS } from "../../styles/theme";
import { useTheme } from "../../contexts/ThemeContext";

import {
  fetchUserLists,
  saveNewList,
} from "../SavedListsScreen/SavedListsLogic";
import { saveToList } from "../SavedListsScreen/SavedSongLogic";
import { supabase } from "../../util/supabase";
import { logRecentlyViewedSong } from "../../util/recentlyViewed";
import { findClosestVocalRangeFit, noteToValue } from "./RangeBestFit";
import SongRangeRecommendation from "./SongRangeRecommendation";
import Piano from '../../components/Piano/Piano';
import { getPianoAudioFile } from "../../util/pianoNotes";
import { NoteSampler } from "../../util/samplePool";
import { showVerifiedRangeInfo } from "../../util/verifiedInfo";
import { useAdminStatus } from "../../util/adminUtils";
import SongImage from "../../components/SongImage/SongImage";
import { Skeleton } from "../../components/Skeleton/Skeleton";
import { SongImage as SongImageData } from "../../util/songImages";
import SingThisModal from "./SingThisModal";
import SongMetadataCard from "./SongMetadataCard";
import FeaturedReasonsCard from "./FeaturedReasonsCard";
import { FeaturedHintBadge, FeaturedHintCallout } from "../../components/Featured/FeaturedHint";
import { FeaturedInfo, voiceTypeHighlights } from "../../util/featuredSongs";
import { fetchSongMetadata, SongMetadata } from "../../util/songMetadata";
import { goToStackScreen, isSameArtist } from "../../navigation/stackNav";


// SongDetailsScreen component:
// Displays details of a song, including vocal range and options to save it to a list.
export const SongDetailsScreen = ({ route, navigation }: any) => {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  
  const { name, artist, vocalRange } = route.params;

  const { male, female, maleOutOfRange, femaleOutOfRange } =
    findClosestVocalRangeFit(vocalRange);

  // Opened from Featured: sparkle badges beside each section that was part of
  // the pick. One callout open at a time; tapping its sparkle again closes it.
  const featured: FeaturedInfo | undefined = route.params.featured;
  const voiceHints = useMemo(
    () => voiceTypeHighlights(featured?.userVoiceType, { male, female }),
    [featured?.userVoiceType, male, female]
  );
  const [openHint, setOpenHint] = useState<"range" | "male" | "female" | "tessitura" | null>(null);
  const toggleHint = (hint: NonNullable<typeof openHint>) =>
    setOpenHint((current) => (current === hint ? null : hint));

  const [isModalVisible, setModalVisible] = useState(false);
  const [customListName, setCustomListName] = useState("");
  const [existingLists, setExistingLists] = useState<any[]>([]);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isIssueModalVisible, setIssueModalVisible] = useState(false);
  const [issueText, setIssueText] = useState("");
  // Keeps the reference notes loaded so tapping one plays instantly
  const [sampler] = useState(() => new NoteSampler(getPianoAudioFile, { maxLoaded: 6 }));
  const lastReferenceNoteRef = useRef<string | null>(null);
  const [isSingModalVisible, setSingModalVisible] = useState(false);
  const { isAdmin } = useAdminStatus();
  // undefined while the artwork lookup is still running, null if none found.
  const [songImage, setSongImage] = useState<SongImageData | null | undefined>(undefined);
  const [metadata, setMetadata] = useState<SongMetadata | null>(null);
  const [metadataLoading, setMetadataLoading] = useState(true);

  // Parse vocal range to extract lowest and highest notes
  const parseVocalRange = (range: string) => {
    if (!range) return { lowest: '', highest: '', octaveRange: '' };

    const parts = range.split(/ - | – /);
    if (parts.length === 2) {
      const lowest = parts[0].trim();
      const highest = parts[1].trim();
      
      const lowValue = noteToValue(lowest);
      const highValue = noteToValue(highest);

      if (!isNaN(lowValue) && !isNaN(highValue)) {
        const octaveDiff = Math.floor(Math.abs(highValue - lowValue) / 12);
        const noteDiff = Math.abs(highValue - lowValue) % 12;
        const octaveRange = `${octaveDiff} octave${octaveDiff !== 1 ? 's' : ''}, ${noteDiff} note${noteDiff !== 1 ? 's' : ''}`;
        return { lowest, highest, octaveRange };
      }

      return { lowest, highest, octaveRange: "Invalid range" };
    }
    return { lowest: range, highest: range, octaveRange: "1,0" };
  };

  const { lowest, highest, octaveRange } = parseVocalRange(vocalRange);
  const singTargets = useMemo(() => {
    try {
      if (!lowest || !highest) {
        return [] as string[];
      }

      noteToValue(lowest);
      noteToValue(highest);

      return lowest === highest ? [lowest] : [lowest, highest];
    } catch {
      return [] as string[];
    }
  }, [lowest, highest]);

  const notesToPreload = useMemo(
    () => [lowest, highest].filter((n, i, arr) => !!n && arr.indexOf(n) === i),
    [lowest, highest]
  );

  const stopReferenceSound = useCallback(async () => {
    lastReferenceNoteRef.current = null;
    await sampler.stopAll();
  }, [sampler]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await Audio.setAudioModeAsync({
          allowsRecordingIOS: false,
          playsInSilentModeIOS: true,
          shouldDuckAndroid: true,
          playThroughEarpieceAndroid: false,
        });
      } catch {}
      // Load the song's lowest/highest notes ahead of time so a tap is instant
      for (const note of notesToPreload) {
        if (cancelled) return;
        await sampler.prepare(note);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sampler, notesToPreload]);

  useEffect(() => {
    return () => {
      void sampler.dispose();
    };
  }, [sampler]);

  const playReferenceNote = useCallback(async (note: string) => {
    if (!note) return;

    if (!sampler.hasSource(note)) {
      Alert.alert("Note unavailable", `No audio sample found for ${note}.`);
      return;
    }

    try {
      // Cut off a different note that is still ringing; re-tapping the same
      // note simply restarts it.
      const previous = lastReferenceNoteRef.current;
      if (previous && previous !== note) void sampler.stop(previous);
      lastReferenceNoteRef.current = note;
      await sampler.play(note);
    } catch (error) {
      console.error("Error playing reference note:", error);
      Alert.alert("Playback Error", "Could not play this note right now.");
    }
  }, [sampler]);

  const handleOpenSingModal = useCallback(() => {
    void stopReferenceSound();
    setSingModalVisible(true);
  }, [stopReferenceSound]);

  const handleCloseSingModal = useCallback(() => {
    setSingModalVisible(false);
  }, []);

  // Extra facts (tempo, tessitura, genre...). Missing for un-enriched songs,
  // in which case the card renders nothing and the screen is unchanged.
  useEffect(() => {
    let cancelled = false;
    setMetadataLoading(true);
    setSongImage(undefined);

    void (async () => {
      const result = await fetchSongMetadata(name, artist ?? null);
      if (!cancelled) {
        setMetadata(result);
        setMetadataLoading(false);
      }
    })();

    return () => {
      cancelled = true;      // don't set state after navigating away
    };
  }, [name, artist]);

  // Record this song in the device-local "recently viewed" history
  useEffect(() => {
    void logRecentlyViewedSong({
      name,
      artist,
      vocalRange,
      username: route.params.username,
    });
  }, [name, artist, vocalRange]);

  // Check if the user is logged in and set header options
  useEffect(() => {
    const checkLoginStatus = async () => {
      const session = supabase.auth.session();
      setIsLoggedIn(!!session);

      supabase.auth.onAuthStateChange(
        (_event: string, session: { user: any } | null) => {
          setIsLoggedIn(!!session);
        }
      );
    };

    checkLoginStatus();
  }, []);

  // Dynamically update the header button
  useEffect(() => {
    navigation.setOptions({
      headerRight: () =>
        isLoggedIn ? (
          <TouchableOpacity onPress={() => setModalVisible(true)}>
            <Ionicons
              name="add-circle-outline"
              size={30}
              color={COLORS.primary}
              style={{ marginRight: 15 }}
            />
          </TouchableOpacity>
        ) : null,
    });
  }, [isLoggedIn, navigation]);

  // Fetch the user's existing lists when the modal is opened
  useEffect(() => {
    const loadLists = async () => {
      const lists = await fetchUserLists();
      setExistingLists(lists || []);
    };

    if (isModalVisible) {
      loadLists();
    }
  }, [isModalVisible]);

  // Check if the modal should open based on route params:
  useEffect(() => {
    if (route.params?.showAddToListModal) {
      setModalVisible(true);
      navigation.setParams({ showAddToListModal: false });
    }
  }, [route.params?.showAddToListModal]);

  // Helper function to get out-of-range message
  const getOutOfRangeMessage = (outOfRange: string | null) => {
    if (outOfRange === "lower") {
      return "(This song is lower than the typical range for this category, it may be very difficult to sing. Consider transposing.)";
    }
    if (outOfRange === "higher") {
      return "(This song is higher than the typical range for this category. Consider transposing.)";
    }
    return null;
  };

  // Function to handle saving to a custom list
  const handleSaveToCustomList = async () => {
    if (customListName.trim() === "") {
      Alert.alert("Error", "Please enter a list name.");
      return;
    }

    try {
      await saveNewList(customListName);
      await saveToList(name, artist, vocalRange, customListName);
      setCustomListName("");
      setModalVisible(false);
      const updatedLists = await fetchUserLists();
      setExistingLists(updatedLists || []);
      Alert.alert("Success", `Added "${name}" to "${customListName}"`);
    } catch (error) {
      console.error("Error saving to custom list:", error);
      Alert.alert("Error", "Could not save the song to the new list.");
    }
  };

  const handleSaveToExistingList = async (listName: string) => {
    await saveToList(name, artist, vocalRange, listName);
    setModalVisible(false);
  };

  // Function to handle artist, sends user to artist page.
  // Reuses the artist screen already in the stack when it is the same artist
  // (the usual case: the user came here from it), so Artist -> Song -> Artist
  // stays two screens deep instead of stacking a duplicate that back has to
  // walk through. See goToStackScreen.
  const handleArtistPress = () => {
    goToStackScreen(navigation, "ArtistDetails", { name: artist }, (params) =>
      isSameArtist(params, artist)
    );
  };

  // Submit the issue report to Supabase
  const handleSubmitIssue = async () => {
    if (!issueText.trim()) {
      Alert.alert("Error", "Please enter an issue description.");
      return;
    }

    try {
      const session = supabase.auth.session();
      if (!session) {
        Alert.alert(
          "Sign In Required",
          "You must be signed in to report an issue."
        );
        return;
      }

      const user = supabase.auth.user();

      if (!user) {
        Alert.alert(
          "Sign In Required",
          "You must be signed in to report an issue."
        );
        return;
      }

      let username = user.user_metadata?.display_name;

      if (!username || username.trim() === "") {
        Alert.alert(
          "Set Username",
          "Your username is missing. Please go to profile settings and set a display name."
        );
        return;
      }

      const issuePayload = {
        song_id: route.params.song_id || null,
        song_name: name,
        vocal_range: vocalRange,
        user_id: user.id,
        username: username,
        user_email: user.email || "No email",
        issue_text: issueText,
        status: "pending",
      };

      const { error } = await supabase.from("issues").insert([issuePayload]);

      if (error) {
        console.error("Supabase Insert Error:", error);
        Alert.alert("Error", `Failed to submit issue: ${error.message}`);
        return;
      }

      Alert.alert("Success", "Issue reported successfully.");
      setIssueText("");
      setIssueModalVisible(false);
    } catch (error) {
      console.error("Unexpected Error submitting issue:", error);
      Alert.alert("Error", "Something went wrong. Please try again.");
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      {/* Album / Song Art */}
      <View style={styles.albumArtContainer}>
        <View style={styles.albumArt}>
          <SongImage
            name={name}
            artist={artist}
            size={280}
            borderRadius={20}
            onResolved={setSongImage}
            showLoadingSkeleton
          />
        </View>
        {songImage === undefined ? (
          <Skeleton width={120} height={12} style={styles.attributionSkeleton} />
        ) : songImage?.attributionUrl ? (
          <TouchableOpacity
            onPress={() => Linking.openURL(songImage.attributionUrl!)}
            activeOpacity={0.7}
          >
            <Text style={styles.attributionText}>
              Artwork via {songImage.attributionLabel}
            </Text>
          </TouchableOpacity>
        ) : (
          <Text style={styles.attributionTextMuted}>{artist?.toUpperCase() || "UNKNOWN"}</Text>
        )}
      </View>

      {/* Song Title */}
      <Text style={styles.songTitle}>{name}</Text>

      {/* Artist Name - tappable, navigates to the artist page */}
      {artist && (
        <TouchableOpacity
          onPress={handleArtistPress}
          activeOpacity={0.7}
          style={styles.artistRow}
        >
          <Text style={styles.artistName}>{artist}</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.primary} />
        </TouchableOpacity>
      )}

      {/* Status Badge */}
      {route.params.username ? (
        <View style={styles.statusBadge}>
          <Text style={styles.statusText}>Uploaded by: {route.params.username}</Text>
        </View>
      ) : (
        <TouchableOpacity
          style={styles.statusBadge}
          onPress={showVerifiedRangeInfo}
          activeOpacity={0.7}
        >
          <Ionicons
            name="shield-checkmark-outline"
            size={15}
            color={colors.primary}
            style={{ marginRight: 5 }}
          />
          <Text style={styles.statusTextVerified}>Verified Vocal Range</Text>
          <Ionicons
            name="information-circle-outline"
            size={16}
            color={colors.primary}
            style={{ marginLeft: 5 }}
          />
        </TouchableOpacity>
      )}

      {/* Opened from Featured: explain the pick before anything else */}
      {featured && <FeaturedReasonsCard info={featured} />}

      {/* Vocal Range Header */}
      {vocalRange && (
        <>
          <View style={[styles.vocalRangeHeader, featured?.highlights && openHint === "range" && styles.vocalRangeHeaderOpen]}>
            <Text style={styles.vocalRangeIcon}>🎤</Text>
            <Text style={styles.vocalRangeTitle}>Vocal Range: {vocalRange}</Text>
            {featured?.highlights && (
              <View style={styles.featuredHintSpacer}>
                <FeaturedHintBadge
                  highlight={featured.highlights.range}
                  expanded={openHint === "range"}
                  onPress={() => toggleHint("range")}
                />
              </View>
            )}
          </View>
          {featured?.highlights && openHint === "range" && (
            <View style={styles.featuredCalloutWrap}>
              <FeaturedHintCallout highlight={featured.highlights.range} />
            </View>
          )}

          <Piano vocalRange={vocalRange} />

          {/* Range Details */}
          <View style={styles.rangeDetails}>
            <View style={styles.rangeItem}>
              <Text style={styles.rangeLabel}>Lowest Note:</Text>
              <View style={styles.rangeValueWithAudio}>
                <Text style={styles.rangeValue}>{lowest}</Text>
                <TouchableOpacity
                  style={styles.noteAudioButton}
                  onPress={() => {
                    void playReferenceNote(lowest);
                  }}
                >
                  <Ionicons
                    name="volume-high-outline"
                    size={20}
                    color={colors.textSecondary}
                  />
                </TouchableOpacity>
              </View>
            </View>
            <View style={styles.rangeItem}>
              <Text style={styles.rangeLabel}>Highest Note:</Text>
              <View style={styles.rangeValueWithAudio}>
                <Text style={styles.rangeValue}>{highest}</Text>
                <TouchableOpacity
                  style={styles.noteAudioButton}
                  onPress={() => {
                    void playReferenceNote(highest);
                  }}
                >
                  <Ionicons
                    name="volume-high-outline"
                    size={20}
                    color={colors.textSecondary}
                  />
                </TouchableOpacity>
              </View>
            </View>
            <View style={styles.rangeItem}>
              <Text style={styles.rangeLabel}>Octave Range:</Text>
              <Text style={styles.rangeValue}>{octaveRange}</Text>
            </View>
          </View>

          {/* Best Fit Section */}
          <View style={styles.bestFitSection}>
            <Text style={styles.bestFitTitle}>Best Fit Analysis</Text>
            <View style={styles.bestFitCard}>
              <View style={styles.bestFitRow}>
                <View style={styles.bestFitText}>
                  <Text style={styles.bestFitLabel}>Male Voice:</Text>
                  <Text style={styles.bestFitValue}>{male}</Text>
                </View>
                {voiceHints.male && (
                  <FeaturedHintBadge
                    highlight={voiceHints.male}
                    expanded={openHint === "male"}
                    onPress={() => toggleHint("male")}
                  />
                )}
              </View>
              {maleOutOfRange && (
                <Text style={styles.outOfRangeText}>
                  {getOutOfRangeMessage(maleOutOfRange)}
                </Text>
              )}
              {voiceHints.male && openHint === "male" && <FeaturedHintCallout highlight={voiceHints.male} />}
            </View>
            <View style={styles.bestFitCard}>
              <View style={styles.bestFitRow}>
                <View style={styles.bestFitText}>
                  <Text style={styles.bestFitLabel}>Female Voice:</Text>
                  <Text style={styles.bestFitValue}>{female}</Text>
                </View>
                {voiceHints.female && (
                  <FeaturedHintBadge
                    highlight={voiceHints.female}
                    expanded={openHint === "female"}
                    onPress={() => toggleHint("female")}
                  />
                )}
              </View>
              {femaleOutOfRange && (
                <Text style={styles.outOfRangeText}>
                  {getOutOfRangeMessage(femaleOutOfRange)}
                </Text>
              )}
              {voiceHints.female && openHint === "female" && <FeaturedHintCallout highlight={voiceHints.female} />}
            </View>
          </View>

          <View style={styles.singAction}>
            <TouchableOpacity style={styles.singButton} onPress={handleOpenSingModal}>
              <Ionicons name="mic-outline" size={18} color={colors.buttonText} />
              <Text style={styles.singButtonText}>SING IT!</Text>
            </TouchableOpacity>
          </View>
        </>
      )}

      {/* Tempo / tessitura / genre / year / length - hidden when unknown */}
      <SongMetadataCard
        metadata={metadata}
        loading={metadataLoading}
        songName={name}
        artistName={artist}
        onPlayNote={(note) => {
          void playReferenceNote(note);
        }}
        featuredTessitura={featured?.highlights?.tessitura}
        featuredTessituraOpen={openHint === "tessitura"}
        onToggleFeaturedTessitura={() => toggleHint("tessitura")}
      />

      {/* Personalized Recommendation Component */}
      <SongRangeRecommendation songVocalRange={vocalRange} isLoggedIn={isLoggedIn} />

      {/* Action Buttons */}
      {isLoggedIn && (
        <View style={styles.actionButtons}>
          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => setModalVisible(true)}
          >
            <Text style={styles.primaryButtonText}>ADD TO LIST</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Share Button */}
      {/* <TouchableOpacity style={styles.shareButton}>
        <Text style={styles.shareButtonText}>SHARE</Text> // MIGHT ADD THIS LATER
      </TouchableOpacity> */}

      {/* Report Issue Button */}
      <TouchableOpacity
        style={styles.reportButton}
        onPress={() => setIssueModalVisible(true)}
      >
        <Ionicons name="alert-circle-outline" size={24} color={COLORS.primary} />
        <Text style={styles.reportButtonText}>Report Issue</Text>
      </TouchableOpacity>

      {/* Modal for adding to list */}
      <Modal visible={isModalVisible} animationType="slide" transparent>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={{ flex: 1 }}
        >
          <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
            <View style={styles.modalContainer}>
              <View style={styles.modalContent}>
                <Text style={styles.modalTitle}>Add to List</Text>

                <TouchableOpacity
                  style={styles.listOptionAlwaysSaved}
                  onPress={() => handleSaveToExistingList("All Saved Songs")}
                >
                  <Text style={styles.listOptionTextAlwaysSaved}>
                    📌 All Saved Songs (Auto-added)
                  </Text>
                </TouchableOpacity>

                <FlatList
                  data={existingLists.filter(
                    (list) => list.name !== "All Saved Songs"
                  )}
                  keyExtractor={(item) => item.id.toString()}
                  renderItem={({ item }) => (
                    <TouchableOpacity
                      style={styles.listOption}
                      onPress={() => handleSaveToExistingList(item.name)}
                    >
                      <Text style={styles.listOptionText}>{item.name}</Text>
                    </TouchableOpacity>
                  )}
                  ListEmptyComponent={
                    <Text style={styles.noListText}>No saved lists found.</Text>
                  }
                  keyboardShouldPersistTaps="handled"
                />

                <TextInput
                  style={styles.input}
                  placeholder="Custom List Name"
                  value={customListName}
                  onChangeText={setCustomListName}
                  placeholderTextColor={colors.textPlaceholder}
                />

                <TouchableOpacity
                  style={styles.modalButton}
                  onPress={handleSaveToCustomList}
                >
                  <Text style={styles.modalButtonText}>Add to New List</Text>
                </TouchableOpacity>

                <TouchableOpacity 
                  style={styles.modalCancelButton}
                  onPress={() => setModalVisible(false)}
                >
                  <Text style={styles.modalCancelText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            </View>
          </TouchableWithoutFeedback>
        </KeyboardAvoidingView>
      </Modal>

      {/* Issue Report Modal */}
      <Modal visible={isIssueModalVisible} animationType="slide" transparent>
        <View style={styles.modalContainer}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Report an Issue</Text>
            <TextInput
              style={styles.issueInput}
              placeholder="Describe the issue... contact voicevaultcontact@gmail.com if this issue fails to send."
              value={issueText}
              onChangeText={setIssueText}
              multiline
              placeholderTextColor={colors.textPlaceholder}
            />
            <TouchableOpacity 
              style={styles.modalButton}
              onPress={handleSubmitIssue}
            >
              <Text style={styles.modalButtonText}>Submit</Text>
            </TouchableOpacity>
            <TouchableOpacity 
              style={styles.modalCancelButton}
              onPress={() => setIssueModalVisible(false)}
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <SingThisModal
        visible={isSingModalVisible}
        targets={singTargets}
        onClose={handleCloseSingModal}
        song={{ name, artist, vocalRange }}
        isLoggedIn={isLoggedIn}
        onAddToList={() => setModalVisible(true)}
        isAdmin={isAdmin}
      />
    </ScrollView>
  );
};

const createStyles = (colors: typeof import('../../styles/theme').LightColors) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  contentContainer: {
    flexGrow: 1,
    paddingBottom: 40,
  },

  // Album Art
  albumArtContainer: {
    alignItems: 'center',
    marginTop: 30,
    marginBottom: 30,
  },
  albumArt: {
    width: 280,
    height: 280,
    backgroundColor: colors.backgroundCard,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 16,
    elevation: 8,
  },
  albumArtText: {
    fontSize: 60,
    marginBottom: 20,
  },
  albumTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: colors.textPrimary,
    fontFamily: FONTS.primary,
    textAlign: 'center',
    marginBottom: 8,
    paddingHorizontal: 20,
  },
  albumArtist: {
    fontSize: 16,
    color: colors.textSecondary,
    fontFamily: FONTS.primary,
    textAlign: 'center',
    letterSpacing: 2,
  },
  attributionText: {
    fontSize: 11,
    color: colors.link,
    fontFamily: FONTS.primary,
    textAlign: 'center',
    marginTop: 10,
  },
  attributionSkeleton: {
    marginTop: 14,
  },
  attributionTextMuted: {
    fontSize: 14,
    color: colors.textSecondary,
    fontFamily: FONTS.primary,
    textAlign: 'center',
    letterSpacing: 2,
    marginTop: 12,
  },

  // Song Info
  songTitle: {
    fontSize: 36,
    fontWeight: 'bold',
    color: colors.textPrimary,
    fontFamily: FONTS.primary,
    textAlign: 'center',
    marginBottom: 8,
    paddingHorizontal: 20,
  },
  artistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    marginBottom: 20,
  },
  artistName: {
    fontSize: 24,
    color: colors.primary,
    fontFamily: FONTS.primary,
    textAlign: 'center',
    textDecorationLine: 'underline',
  },

  // Status Badge
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: colors.backgroundTertiary,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 30,
  },
  statusText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontFamily: FONTS.primary,
    fontWeight: 'bold',
  },
  statusTextVerified: {
    fontSize: 12,
    color: colors.primary,
    fontFamily: FONTS.primary,
    fontWeight: 'bold',
  },

  // Vocal Range
  vocalRangeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 30,
  },
  vocalRangeIcon: {
    fontSize: 24,
    marginRight: 12,
  },
  vocalRangeTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: colors.textPrimary,
    fontFamily: FONTS.primary,
  },
  // The open callout sits between the header and the piano, so the header
  // gives up its bottom margin to the callout.
  vocalRangeHeaderOpen: {
    marginBottom: 0,
  },
  featuredHintSpacer: {
    marginLeft: 10,
  },
  featuredCalloutWrap: {
    paddingHorizontal: 20,
    marginBottom: 24,
  },
  bestFitRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  bestFitText: {
    flex: 1,
  },

  

  // Range Details
  rangeDetails: {
    paddingHorizontal: 20,
    marginBottom: 30,
  },
  rangeItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  rangeLabel: {
    fontSize: 18,
    color: colors.textSecondary,
    fontFamily: FONTS.primary,
    flex: 1,
  },
  rangeValue: {
    fontSize: 20,
    fontWeight: 'bold',
    color: colors.textPrimary,
    fontFamily: FONTS.primary,
  },
  rangeValueWithAudio: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  noteAudioButton: {
    marginLeft: 8,
    padding: 4,
  },

  // Best Fit Section
  bestFitSection: {
    paddingHorizontal: 20,
    marginBottom: 30,
  },
  bestFitTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: colors.textPrimary,
    fontFamily: FONTS.primary,
    marginBottom: 15,
  },
  bestFitCard: {
    backgroundColor: colors.backgroundTertiary,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  bestFitLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textPrimary,
    fontFamily: FONTS.primary,
    marginBottom: 4,
  },
  bestFitValue: {
    fontSize: 18,
    fontWeight: 'bold',
    color: colors.primary,
    fontFamily: FONTS.primary,
  },
  outOfRangeText: {
    fontSize: 12,
    color: colors.textTertiary,
    fontFamily: FONTS.primary,
    marginTop: 4,
    fontStyle: 'italic',
  },
  singAction: {
    paddingHorizontal: 20,
    marginTop: -10,
    marginBottom: 22,
  },

  // Action Buttons
  actionButtons: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    gap: 15,
    marginBottom: 20,
    marginTop: 20, // Add this line
  },
  primaryButton: {
    flex: 1,
    backgroundColor: colors.primary,
    paddingVertical: 16,
    borderRadius: 8,
    alignItems: 'center',
  },
  primaryButtonText: {
    color: colors.buttonText,
    fontSize: 14,
    fontWeight: 'bold',
    fontFamily: FONTS.primary,
    letterSpacing: 1,
  },
  singButton: {
    width: '100%',
    backgroundColor: colors.secondary,
    paddingVertical: 16,
    borderRadius: 8,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  singButtonText: {
    color: colors.buttonText,
    fontSize: 14,
    fontWeight: 'bold',
    fontFamily: FONTS.primary,
    letterSpacing: 1,
  },

  // Share Button
  shareButton: {
    marginHorizontal: 20,
    backgroundColor: 'transparent',
    paddingVertical: 16,
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: colors.textSecondary,
    marginBottom: 20,
  },
  shareButtonText: {
    color: colors.textSecondary,
    fontSize: 16,
    fontWeight: 'bold',
    fontFamily: FONTS.primary,
    letterSpacing: 1,
  },

  // Report Button
  reportButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 20,
    paddingVertical: 12,
  },
  reportButtonText: {
    color: colors.primary,
    fontSize: 14,
    fontFamily: FONTS.primary,
    marginLeft: 8,
  },

  // Modal Styles
  modalContainer: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: colors.backgroundCard,
    borderRadius: 20,
    padding: 25,
    width: '90%',
    maxHeight: '80%',
  },
  modalTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: colors.textPrimary,
    textAlign: 'center',
    marginBottom: 20,
    fontFamily: FONTS.primary,
  },
  listOptionAlwaysSaved: {
    backgroundColor: colors.secondary,
    padding: 14,
    borderRadius: 8,
    marginVertical: 4,
    alignItems: 'center',
  },
  listOptionTextAlwaysSaved: {
    fontSize: 16,
    color: colors.buttonText,
    fontWeight: 'bold',
    fontFamily: FONTS.primary,
  },
  listOption: {
    backgroundColor: colors.backgroundTertiary,
    padding: 14,
    borderRadius: 8,
    marginVertical: 4,
    alignItems: 'center',
  },
  listOptionText: {
    fontSize: 16,
    color: colors.textPrimary,
    fontFamily: FONTS.primary,
  },
  noListText: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    marginVertical: 20,
    fontFamily: FONTS.primary,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 12,
    marginVertical: 10,
    fontSize: 16,
    fontFamily: FONTS.primary,
    backgroundColor: colors.inputBackground,
    color: colors.textPrimary,
  },
  modalButton: {
    backgroundColor: colors.primary,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 10,
  },
  modalButtonText: {
    color: colors.buttonText,
    fontSize: 16,
    fontWeight: 'bold',
    fontFamily: FONTS.primary,
  },
  modalCancelButton: {
    backgroundColor: 'transparent',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 10,
  },
  modalCancelText: {
    color: colors.textSecondary,
    fontSize: 16,
    fontFamily: FONTS.primary,
  },
  issueInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 12,
    height: 120,
    textAlignVertical: 'top',
    marginVertical: 10,
    fontSize: 16,
    fontFamily: FONTS.primary,
  },
});
