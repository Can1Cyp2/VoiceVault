// app/screens/PianoScreen/PianoScreen.tsx

import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Dimensions,
  StatusBar,
  TouchableOpacity,
  Platform,
} from "react-native";
import type { ScrollViewInstance } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Audio } from "../../util/audio";
import { NoteSampler } from "../../util/samplePool";
import { getPianoAudioFile } from "../../util/pianoNotes";
import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useFocusEffect } from "@react-navigation/native";
import { RootStackParamList } from "../../navigation/StackNavigator";
import { useTheme } from "../../contexts/ThemeContext";
import * as ScreenOrientation from "expo-screen-orientation";

// ─── Layout ─────────────────────────────────────────────────────
const INITIAL_KEY_WIDTH = 52;
const MIN_KEY_WIDTH = 30;
const MAX_KEY_WIDTH = 90;
const BLACK_KEY_RATIO = 0.625;

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

interface NoteInfo {
  name: string;
  isBlack: boolean;
  octave: number;
  frequency: number;
  midiNote: number;
}

function generateNotes(): NoteInfo[] {
  const notes: NoteInfo[] = [];
  for (let midi = 24; midi <= 96; midi++) {
    const noteIndex = (midi - 24) % 12;
    const octave = Math.floor((midi - 12) / 12);
    const noteName = NOTE_NAMES[noteIndex];
    const isBlack = noteName.includes("#");
    const frequency = 440 * Math.pow(2, (midi - 69) / 12);
    notes.push({ name: `${noteName}${octave}`, isBlack, octave, frequency, midiNote: midi });
  }
  return notes;
}

const ALL_NOTES = generateNotes();
const WHITE_NOTES = ALL_NOTES.filter((n) => !n.isBlack);
const BLACK_NOTES = ALL_NOTES.filter((n) => n.isBlack);

// ─── Audio ─────────────────────────────────────────────────────
// How many notes stay loaded (and ready to play instantly) at once.
const MAX_LOADED_NOTES = 30;

// Notes to preload on mount: the ones closest to middle C first, since that is
// where the keyboard opens.
const PRELOAD_NOTES = [...ALL_NOTES]
  .sort((x, y) => Math.abs(x.midiNote - 60) - Math.abs(y.midiNote - 60))
  .slice(0, MAX_LOADED_NOTES)
  .map((n) => n.name);

function getBlackKeyPosition(note: NoteInfo, whiteKeyWidth: number, blackKeyWidth: number): number {
  const whiteKeysBefore = WHITE_NOTES.filter((w) => w.midiNote < note.midiNote).length;
  return whiteKeysBefore * whiteKeyWidth - blackKeyWidth / 2;
}

function withAlpha(color: string, alpha: number): string {
  const safeAlpha = Math.min(1, Math.max(0, alpha));

  if (color.toLowerCase() === "tomato") {
    return `rgba(255, 99, 71, ${safeAlpha})`;
  }

  if (/^#[0-9A-Fa-f]{6}$/.test(color)) {
    const r = parseInt(color.slice(1, 3), 16);
    const g = parseInt(color.slice(3, 5), 16);
    const b = parseInt(color.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
  }

  if (/^#[0-9A-Fa-f]{3}$/.test(color)) {
    const r = parseInt(color[1] + color[1], 16);
    const g = parseInt(color[2] + color[2], 16);
    const b = parseInt(color[3] + color[3], 16);
    return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
  }

  return color;
}

// ─── Component ──────────────────────────────────────────────────
type PianoScreenProps = NativeStackScreenProps<RootStackParamList, "Piano">;

export default function PianoScreen({ navigation }: PianoScreenProps) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  const [activeNotes, setActiveNotes] = useState<Set<string>>(new Set());
  const [showLabels, setShowLabels] = useState(true);
  const [sustain, setSustain] = useState(false);
  const [lastPlayedNote, setLastPlayedNote] = useState<string | null>(null);
  const soundRefs = useRef<Map<string, Audio.Sound[]>>(new Map());
  // Keeps note samples loaded and rewound so a key press is a single play()
  // call instead of loading a new player every time.
  const [sampler] = useState(
    () => new NoteSampler(getPianoAudioFile, { maxLoaded: MAX_LOADED_NOTES })
  );
  const heldNotes = useRef<Set<string>>(new Set());
  // Bumped on every scroll and on unmount so an outdated preload loop stops
  const preloadRunRef = useRef(0);
  const sustainRef = useRef(false);
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const [pianoHeight, setPianoHeight] = useState(240);
  const whiteKeyHeight = pianoHeight;
  const blackKeyHeight = Math.round(pianoHeight * BLACK_KEY_RATIO);

  const [scrollLocked, setScrollLocked] = useState(false);
  const [keyWidth, setKeyWidth] = useState(INITIAL_KEY_WIDTH);
  const whiteKeyWidth = keyWidth;
  const blackKeyWidth = keyWidth * BLACK_KEY_RATIO;
  
  const handleZoomIn = () => setKeyWidth(prev => Math.min(MAX_KEY_WIDTH, prev + 10));
  const handleZoomOut = () => setKeyWidth(prev => Math.max(MIN_KEY_WIDTH, prev - 10));

  const handleExitToSearch = useCallback(() => {
    // Restore portrait before leaving piano to avoid transient landscape artifacts.
    ScreenOrientation.lockAsync(
      ScreenOrientation.OrientationLock.PORTRAIT_UP
    ).catch(() => {});
    navigation.navigate("Search");
  }, [navigation]);

  // Lock to landscape on focus, restore portrait on blur
  useFocusEffect(
    useCallback(() => {
      ScreenOrientation.lockAsync(
        ScreenOrientation.OrientationLock.LANDSCAPE
      ).catch(() => {});

      return () => {
        ScreenOrientation.lockAsync(
          ScreenOrientation.OrientationLock.PORTRAIT_UP
        ).catch(() => {});
      };
    }, [])
  );

  // Configure audio, then preload the notes nearest middle C one at a time
  // (staggered so the screen stays responsive while they load)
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
      } catch (error) {
        console.warn("Error configuring piano audio mode:", error);
      }
      for (const name of PRELOAD_NOTES) {
        if (cancelled) return;
        await sampler.prepare(name);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sampler]);

  useEffect(() => {
    const unsubscribe = navigation.addListener("beforeRemove", (event) => {
      if (event.data.action.type !== "GO_BACK") {
        return;
      }

      event.preventDefault();
      handleExitToSearch();
    });

    return unsubscribe;
  }, [navigation, handleExitToSearch]);

  // Scroll to middle C on mount
  useEffect(() => {
    const timer = setTimeout(() => {
      if (scrollViewRef.current) {
        const c4WhiteIndex = WHITE_NOTES.findIndex((n) => n.name === "C4");
        const scrollTo = Math.max(
          0,
          c4WhiteIndex * whiteKeyWidth - Dimensions.get("window").width / 2
        );
        scrollViewRef.current.scrollTo({ x: scrollTo, animated: false });
      }
    }, 300);
    return () => clearTimeout(timer);
  }, []);

  // Cleanup sounds on unmount
  useEffect(() => {
    return () => {
      preloadRunRef.current += 1;
      soundRefs.current.clear();
      void sampler.dispose();
    };
  }, [sampler]);

  // Keep sustainRef in sync so callbacks always see latest value
  useEffect(() => {
    sustainRef.current = sustain;
  }, [sustain]);

  const stopAllSounds = useCallback(async () => {
    soundRefs.current.clear();
    setActiveNotes(new Set());
    // stopAsync rewinds each player, so they stay loaded and ready to play
    await sampler.stopAll();
  }, [sampler]);

  // Remove a specific sound from the ref tracking
  const removeSound = useCallback((noteName: string, sound: Audio.Sound) => {
    const arr = soundRefs.current.get(noteName);
    if (arr) {
      const idx = arr.indexOf(sound);
      if (idx !== -1) arr.splice(idx, 1);
      if (arr.length === 0) {
        soundRefs.current.delete(noteName);
        setActiveNotes((prev) => {
          const next = new Set(prev);
          next.delete(noteName);
          return next;
        });
      }
    }
  }, []);

  // Fade out and stop a specific sound. The player stays loaded; stopping it
  // rewinds it so the next press of the same key is instant.
  const fadeOutSound = useCallback(async (sound: Audio.Sound, noteName: string) => {
    try {
      const generation = sound.generation;
      await sound.setVolumeAsync(0.2);
      setTimeout(async () => {
        // If the key was struck again during the fade, leave the new note alone.
        if (sound.generation === generation) {
          try {
            await sound.stopAsync();
          } catch {}
          removeSound(noteName, sound);
        }
      }, 150);
    } catch {}
  }, [removeSound]);

  // Core: play a note from its preloaded player, return the Sound that is playing
  const triggerNote = useCallback(async (note: NoteInfo, releaseIfNotHeld = false): Promise<Audio.Sound | null> => {
    try {
      const sound = await sampler.play(note.name);
      if (!sound) return null;

      const existing = soundRefs.current.get(note.name) || [];
      if (!existing.includes(sound)) existing.push(sound);
      soundRefs.current.set(note.name, existing);

      sound.setOnPlaybackStatusUpdate((status) => {
        if (status.didJustFinish) {
          // The player rewinds itself and stays loaded for the next press
          removeSound(note.name, sound);

          // Only retrigger while holding in non-sustain mode.
          // With sustain enabled, let the sample end naturally once.
          if (!sustainRef.current && heldNotes.current.has(note.name)) {
            triggerNote(note);
          }
        }
      });

      // The key was let go while this note was still loading (first press of a
      // note that wasn't preloaded yet): release it like a normal key-up.
      if (releaseIfNotHeld && !sustainRef.current && !heldNotes.current.has(note.name)) {
        fadeOutSound(sound, note.name);
      }

      return sound;
    } catch (error) {
      console.warn("Error playing note:", note.name, error);
      return null;
    }
  }, [removeSound, sampler, fadeOutSound]);

  // After the keyboard is scrolled, make sure the keys now on screen are loaded
  // so the first press in a new register is as quick as any other.
  const preloadVisibleNotes = useCallback(
    (offsetX: number) => {
      const viewWidth = Dimensions.get("window").width;
      const firstWhite = Math.max(0, Math.floor(offsetX / whiteKeyWidth) - 1);
      const lastWhite = Math.min(
        WHITE_NOTES.length - 1,
        Math.ceil((offsetX + viewWidth) / whiteKeyWidth) + 1
      );
      const lo = ALL_NOTES.indexOf(WHITE_NOTES[firstWhite]);
      const hi = ALL_NOTES.indexOf(WHITE_NOTES[lastWhite]);
      if (lo < 0 || hi < 0) return;
      const run = ++preloadRunRef.current;
      void (async () => {
        for (let i = lo; i <= hi; i++) {
          if (preloadRunRef.current !== run) return;
          await sampler.prepare(ALL_NOTES[i].name);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      })();
    },
    [sampler, whiteKeyWidth]
  );

  // --- Touch handlers ---

  const onKeyDown = useCallback((note: NoteInfo) => {
    heldNotes.current.add(note.name);
    // Sound first, visuals after: the re-render below must not sit in front of the audio
    triggerNote(note, true);
    setActiveNotes((prev) => new Set(prev).add(note.name));
    setLastPlayedNote(note.name);
  }, [triggerNote]);

  const onKeyUp = useCallback((note: NoteInfo) => {
    heldNotes.current.delete(note.name);

    // With sustain: let the note ring out naturally (full WAV duration)
    // Without sustain: fade out and stop immediately on release
    if (!sustainRef.current) {
      const sounds = soundRefs.current.get(note.name);
      if (sounds) {
        // Fade out all instances of this note
        const toFade = [...sounds];
        toFade.forEach((s) => fadeOutSound(s, note.name));
      }
    }

    // Clear visual highlight after a brief moment
    setTimeout(() => {
      if (!heldNotes.current.has(note.name)) {
        setActiveNotes((prev) => {
          const next = new Set(prev);
          next.delete(note.name);
          return next;
        });
      }
    }, 100);
  }, [fadeOutSound]);

  // Quick tap (no hold) — play note with timed highlight for non-held taps
  const onQuickTap = useCallback((note: NoteInfo) => {
    setActiveNotes((prev) => new Set(prev).add(note.name));
    setLastPlayedNote(note.name);
    triggerNote(note);

    if (!sustainRef.current) {
      setTimeout(async () => {
        const sounds = soundRefs.current.get(note.name);
        if (sounds && !heldNotes.current.has(note.name)) {
          [...sounds].forEach((s) => fadeOutSound(s, note.name));
        }
      }, 1200);
    }

    // Visual highlight
    setTimeout(() => {
      if (!heldNotes.current.has(note.name)) {
        setActiveNotes((prev) => {
          const next = new Set(prev);
          next.delete(note.name);
          return next;
        });
      }
    }, sustainRef.current ? 800 : 200);
  }, [triggerNote, fadeOutSound]);

  const totalWidth = WHITE_NOTES.length * whiteKeyWidth;

  return (
    <View style={styles.container}>
      <StatusBar hidden />

      {/* ── Top Controls ── */}
      <SafeAreaView edges={["top", "left", "right"]} style={styles.topSafeArea}>
        <View style={styles.topBar}>
          {/* Back button */}
          <TouchableOpacity
            onPress={handleExitToSearch}
            style={styles.backButton}
            activeOpacity={0.7}
          >
            <Ionicons name="chevron-back" size={24} color={colors.textPrimary} />
          </TouchableOpacity>

          {/* Current note display */}
          <View style={styles.noteDisplay}>
            <Text style={styles.noteDisplayText}>
              {lastPlayedNote || "\u266A"}
            </Text>
          </View>

          {/* Controls */}
          <View style={styles.controls}>
            <TouchableOpacity
              style={[
                styles.controlPill,
                sustain && styles.controlPillActive,
              ]}
              onPress={() => {
                if (sustain) stopAllSounds();
                setSustain(!sustain);
              }}
              activeOpacity={0.7}
            >
              <Ionicons
                name={sustain ? "radio-button-on" : "radio-button-off"}
                size={14}
                color={sustain ? colors.primary : colors.textSecondary}
              />
              <Text style={[
                styles.controlPillText,
                sustain && { color: colors.primary },
              ]}>
                Sustain
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.controlPill}
              onPress={() => setShowLabels(!showLabels)}
              activeOpacity={0.7}
            >
              <Ionicons
                name={showLabels ? "eye" : "eye-off"}
                size={14}
                color={colors.textSecondary}
              />
              <Text style={styles.controlPillText}>
                Labels
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.controlPill,
                scrollLocked && styles.controlPillActive,
              ]}
              onPress={() => setScrollLocked(!scrollLocked)}
              activeOpacity={0.7}
            >
              <Ionicons
                name={scrollLocked ? "lock-closed" : "lock-open"}
                size={14}
                color={scrollLocked ? colors.primary : colors.textSecondary}
              />
              <Text style={[
                styles.controlPillText,
                scrollLocked && { color: colors.primary },
              ]}>
                Lock
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.controlPill}
              onPress={handleZoomOut}
              activeOpacity={0.7}
              disabled={keyWidth <= MIN_KEY_WIDTH}
            >
              <Ionicons name="remove-circle-outline" size={14} color={keyWidth <= MIN_KEY_WIDTH ? colors.textSecondary + "50" : colors.textSecondary} />
            </TouchableOpacity>
            
            <TouchableOpacity
              style={styles.controlPill}
              onPress={handleZoomIn}
              activeOpacity={0.7}
              disabled={keyWidth >= MAX_KEY_WIDTH}
            >
              <Ionicons name="add-circle-outline" size={14} color={keyWidth >= MAX_KEY_WIDTH ? colors.textSecondary + "50" : colors.textSecondary} />
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>

      {/* ── Piano Keyboard ── */}
      <View
        style={styles.pianoScroll}
        onLayout={(e) => setPianoHeight(e.nativeEvent.layout.height)}
      >
      <ScrollView
        ref={scrollViewRef}
        horizontal
        scrollEnabled={!scrollLocked}
        showsHorizontalScrollIndicator={false}
        bounces={false}
        disableScrollViewPanResponder={Platform.OS === "android"}
        onMomentumScrollEnd={(e) => preloadVisibleNotes(e.nativeEvent.contentOffset.x)}
        onScrollEndDrag={(e) => preloadVisibleNotes(e.nativeEvent.contentOffset.x)}
        contentContainerStyle={{ width: totalWidth, height: whiteKeyHeight }}
        style={{ flex: 1 }}
      >
        <View style={styles.pianoContainer}>
          {/* White Keys */}
          {WHITE_NOTES.map((note, index) => {
            const isActive = activeNotes.has(note.name);
            const isC = note.name.startsWith("C");
            const keyStyle = [
              styles.whiteKey,
              {
                left: index * whiteKeyWidth,
                width: whiteKeyWidth,
                height: whiteKeyHeight,
              },
              isActive && styles.whiteKeyActive,
              isC && styles.whiteKeyOctaveStart,
            ];

            if (Platform.OS === "android") {
              return (
                <Pressable
                  key={note.name}
                  onPressIn={() => onKeyDown(note)}
                  onPressOut={() => onKeyUp(note)}
                  onTouchCancel={() => onKeyUp(note)}
                  style={keyStyle}
                >
                  {isC && (
                    <View style={styles.octaveMarker}>
                      <Text style={styles.octaveMarkerText}>{note.name}</Text>
                    </View>
                  )}
                  {showLabels && !isC && (
                    <Text style={styles.whiteKeyLabel}>{note.name}</Text>
                  )}
                </Pressable>
              );
            }

            return (
              <View
                key={note.name}
                onTouchStart={() => onKeyDown(note)}
                onTouchEnd={() => onKeyUp(note)}
                onTouchCancel={() => onKeyUp(note)}
                style={keyStyle}
              >
                {isC && (
                  <View style={styles.octaveMarker}>
                    <Text style={styles.octaveMarkerText}>{note.name}</Text>
                  </View>
                )}
                {showLabels && !isC && (
                  <Text style={styles.whiteKeyLabel}>{note.name}</Text>
                )}
              </View>
            );
          })}

          {/* Black Keys */}
          {BLACK_NOTES.map((note) => {
            const isActive = activeNotes.has(note.name);
            const xPos = getBlackKeyPosition(note, whiteKeyWidth, blackKeyWidth);
            const keyStyle = [
              styles.blackKey,
              { left: xPos, width: blackKeyWidth, height: blackKeyHeight },
              isActive && styles.blackKeyActive,
            ];

            if (Platform.OS === "android") {
              return (
                <Pressable
                  key={note.name}
                  onPressIn={() => onKeyDown(note)}
                  onPressOut={() => onKeyUp(note)}
                  onTouchCancel={() => onKeyUp(note)}
                  style={keyStyle}
                >
                  {showLabels && (
                    <Text style={styles.blackKeyLabel}>{note.name}</Text>
                  )}
                </Pressable>
              );
            }

            return (
              <View
                key={note.name}
                onTouchStart={() => onKeyDown(note)}
                onTouchEnd={() => onKeyUp(note)}
                onTouchCancel={() => onKeyUp(note)}
                style={keyStyle}
              >
                {showLabels && (
                  <Text style={styles.blackKeyLabel}>{note.name}</Text>
                )}
              </View>
            );
          })}
        </View>
      </ScrollView>
      </View>
    </View>
  );
}

// ─── Styles ─────────────────────────────────────────────────────
const createStyles = (colors: any, isDark: boolean) => {
  const primaryTint = withAlpha(colors.primary, 0.21);
  const primaryBorderTint = withAlpha(colors.primary, 0.38);

  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    topSafeArea: {
      backgroundColor: colors.backgroundCard,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    topBar: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 12,
    },
    backButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.backgroundTertiary,
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: "center",
      alignItems: "center",
    },
    noteDisplay: {
      backgroundColor: colors.backgroundTertiary,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 16,
      paddingVertical: 4,
      minWidth: 60,
      alignItems: "center",
    },
    noteDisplayText: {
      fontSize: 18,
      fontWeight: "700",
      color: colors.textPrimary,
      letterSpacing: 1,
    },
    controls: {
      flex: 1,
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 8,
    },
    controlPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 20,
      backgroundColor: colors.backgroundTertiary,
      borderWidth: 1,
      borderColor: colors.border,
    },
    controlPillActive: {
      backgroundColor: colors.primary + "20",
      borderColor: colors.primary + "40",
    },
    controlPillText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.textSecondary,
    },
    pianoScroll: {
      flex: 1,
    },
    pianoContainer: {
      flex: 1,
      position: "relative",
    },
    whiteKey: {
      position: "absolute",
      top: 0,
      backgroundColor: "#F8F8F8",
      borderRightWidth: 1,
      borderRightColor: "#D4D4D4",
      borderBottomWidth: 3,
      borderBottomColor: "#BFBFBF",
      justifyContent: "flex-end",
      alignItems: "center",
      paddingBottom: 8,
    },
    whiteKeyActive: {
      backgroundColor: primaryTint,
      borderBottomColor: primaryBorderTint,
    },
    whiteKeyOctaveStart: {
      borderLeftWidth: 2,
      borderLeftColor: "#AAAAAA",
    },
    octaveMarker: {
      position: "absolute",
      bottom: 6,
      backgroundColor: "rgba(0,0,0,0.06)",
      borderRadius: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    octaveMarkerText: {
      fontSize: 10,
      fontWeight: "800",
      color: "#555",
    },
    whiteKeyLabel: {
      fontSize: 9,
      color: "#999",
      fontWeight: "500",
    },
    blackKey: {
      position: "absolute",
      top: 0,
      backgroundColor: "#1A1A1A",
      borderBottomLeftRadius: 5,
      borderBottomRightRadius: 5,
      borderBottomWidth: 3,
      borderBottomColor: "#000",
      justifyContent: "flex-end",
      alignItems: "center",
      paddingBottom: 6,
      zIndex: 10,
      ...Platform.select({
        ios: {
          shadowColor: "#000",
          shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.4,
          shadowRadius: 4,
        },
        android: {
          elevation: 8,
        },
      }),
    },
    blackKeyActive: {
      backgroundColor: colors.primary,
      borderBottomColor: primaryBorderTint,
    },
    blackKeyLabel: {
      fontSize: 7,
      color: "#777",
      fontWeight: "500",
    },
  });
};
