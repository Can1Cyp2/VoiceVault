
// app/components/Piano/Piano.tsx
import React, { useRef, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, useWindowDimensions, TouchableOpacity } from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import { Audio } from '../../util/audio';
import { LightColors } from '../../styles/theme';
import { getPianoAudioFile } from '../../util/pianoNotes';


const MAX_PIANO_WIDTH = 600; // Cap piano width for tablets

const NOTES = [
  'C0', 'C#0', 'D0', 'D#0', 'E0', 'F0', 'F#0', 'G0', 'G#0', 'A0', 'A#0', 'B0',
  'C1', 'C#1', 'D1', 'D#1', 'E1', 'F1', 'F#1', 'G1', 'G#1', 'A1', 'A#1', 'B1',
  'C2', 'C#2', 'D2', 'D#2', 'E2', 'F2', 'F#2', 'G2', 'G#2', 'A2', 'A#2', 'B2',
  'C3', 'C#3', 'D3', 'D#3', 'E3', 'F3', 'F#3', 'G3', 'G#3', 'A3', 'A#3', 'B3',
  'C4', 'C#4', 'D4', 'D#4', 'E4', 'F4', 'F#4', 'G4', 'G#4', 'A4', 'A#4', 'B4',
  'C5', 'C#5', 'D5', 'D#5', 'E5', 'F5', 'F#5', 'G5', 'G#5', 'A5', 'A#5', 'B5',
  'C6', 'C#6', 'D6', 'D#6', 'E6', 'F6', 'F#6', 'G6', 'G#6', 'A6', 'A#6', 'B6',
  'C7', 'C#7', 'D7', 'D#7', 'E7', 'F7', 'F#7', 'G7', 'G#7', 'A7', 'A#7', 'B7',
  'C8'
];

// Use local noteToValue that matches Piano's NOTES array
const noteToValue = (note: string): number => {
  return NOTES.indexOf(note);
};

const Piano = ({ vocalRange }: { vocalRange: string }) => {
  // Live window width (not a module-level constant) so key sizes track the real screen.
  const { width } = useWindowDimensions();
  const pianoWidth = Math.min(width, MAX_PIANO_WIDTH);
  const WHITE_KEY_WIDTH = pianoWidth / 15;
  const BLACK_KEY_WIDTH = WHITE_KEY_WIDTH * 0.6;
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const hasScrolledRef = useRef(false);
  const soundRefs = useRef<Map<string, Audio.Sound[]>>(new Map());
  const [lowNote, highNote] = vocalRange.split(' - ');

  const lowNoteValue = noteToValue(lowNote);
  const highNoteValue = noteToValue(highNote);

  const scrollToRange = () => {
    if (!scrollViewRef.current || lowNoteValue < 0 || highNoteValue < 0) {
      console.log('[Piano] Cannot scroll - missing ref or values:', { 
        hasRef: !!scrollViewRef.current, 
        lowNoteValue, 
        highNoteValue,
        lowNote,
        highNote 
      });
      return;
    }
    
    const whiteKeys = NOTES.filter(note => !note.includes('#'));
    const lowNoteIndex = whiteKeys.findIndex(note => noteToValue(note) >= lowNoteValue);
    const highNoteIndex = whiteKeys.findIndex(note => noteToValue(note) >= highNoteValue);
    
    console.log('[Piano] Scroll calculation:', {
      lowNote,
      highNote,
      lowNoteValue,
      highNoteValue,
      lowNoteIndex,
      highNoteIndex,
      pianoWidth,
      WHITE_KEY_WIDTH
    });
    
    if (lowNoteIndex !== -1) {
      const visibleKeys = Math.floor(pianoWidth / WHITE_KEY_WIDTH);
      // If both notes fit in view, center them
      if (highNoteIndex - lowNoteIndex + 1 <= visibleKeys) {
        const centerIndex = (lowNoteIndex + highNoteIndex) / 2;
        const xOffset = centerIndex * WHITE_KEY_WIDTH - pianoWidth / 2 + WHITE_KEY_WIDTH / 2;
        console.log('[Piano] Centering view - scrolling to:', Math.max(xOffset, 0));
        scrollViewRef.current.scrollTo({ x: Math.max(xOffset, 0), animated: true });
      } else {
        // Otherwise, show the low note at the start
        const xOffset = lowNoteIndex * WHITE_KEY_WIDTH;
        console.log('[Piano] Showing from low note - scrolling to:', Math.max(xOffset, 0));
        scrollViewRef.current.scrollTo({ x: Math.max(xOffset, 0), animated: true });
      }
      hasScrolledRef.current = true;
    } else {
      console.log('[Piano] lowNoteIndex is -1, cannot scroll');
    }
  };

  const handleContentSizeChange = () => {
    if (!hasScrolledRef.current) {
      scrollToRange();
    }
  };

  useEffect(() => {
    Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      shouldDuckAndroid: true,
      playThroughEarpieceAndroid: false,
    }).catch(() => {});

    return () => {
      soundRefs.current.forEach((sounds) => {
        sounds.forEach((sound) => sound.unloadAsync().catch(() => {}));
      });
      soundRefs.current.clear();
    };
  }, []);

  const removeSound = (noteName: string, sound: Audio.Sound) => {
    const sounds = soundRefs.current.get(noteName);
    if (!sounds) return;

    const index = sounds.indexOf(sound);
    if (index !== -1) {
      sounds.splice(index, 1);
    }

    if (sounds.length === 0) {
      soundRefs.current.delete(noteName);
    }
  };

  const playNote = async (note: string) => {
    const audioFile = getPianoAudioFile(note);
    if (!audioFile) return;

    try {
      const { sound } = await Audio.Sound.createAsync(audioFile, {
        shouldPlay: true,
        volume: 1.0,
      });

      const existing = soundRefs.current.get(note) ?? [];
      existing.push(sound);
      soundRefs.current.set(note, existing);

      sound.setOnPlaybackStatusUpdate((status) => {
        if (!status.isLoaded) return;
        if (status.didJustFinish) {
          sound.unloadAsync().catch(() => {});
          removeSound(note, sound);
        }
      });
    } catch (error) {
      console.warn('[Piano] Error playing note:', note, error);
    }
  };

  const whiteKeys = NOTES.filter(note => !note.includes('#'));

  const renderKeys = () => {
    let whiteKeyIndex = 0;
    return NOTES.map((note, index) => {
      const isBlackKey = note.includes('#');
      const isLowNote = note === lowNote;
      const isHighNote = note === highNote;

      if (isBlackKey) {
        return (
          <TouchableOpacity
            key={note}
            activeOpacity={0.8}
            onPress={() => {
              void playNote(note);
            }}
            style={[
              styles.blackKey,
              { width: BLACK_KEY_WIDTH, left: (whiteKeyIndex - 0.5) * WHITE_KEY_WIDTH - BLACK_KEY_WIDTH / 2 },
              isLowNote && styles.highlightedBlackKey,
              isHighNote && styles.highlightedBlackKey,
            ]}
          >
            <Text style={styles.blackKeyLabel}>{note}</Text>
          </TouchableOpacity>
        );
      } else {
        whiteKeyIndex++;
        return (
          <TouchableOpacity
            key={note}
            activeOpacity={0.8}
            onPress={() => {
              void playNote(note);
            }}
            style={[
              styles.whiteKey,
              { width: WHITE_KEY_WIDTH },
              isLowNote && styles.highlightedWhiteKey,
              isHighNote && styles.highlightedWhiteKey,
            ]}
          >
            <Text style={styles.whiteKeyLabel}>{note}</Text>
          </TouchableOpacity>
        );
      }
    });
  };

  return (
    <View style={styles.pianoContainer}>
      <ScrollView
        ref={scrollViewRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.piano}
        onContentSizeChange={handleContentSizeChange}
      >
        {renderKeys()}
      </ScrollView>
    </View>
  );
};

// Always use light mode colors for the piano keyboard
const styles = StyleSheet.create({
  pianoContainer: {
    height: 150,
    marginVertical: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  piano: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  whiteKey: {
    height: 150,
    backgroundColor: LightColors.backgroundCard,
    borderWidth: 1,
    borderColor: LightColors.border,
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingBottom: 10,
  },
  blackKey: {
    position: 'absolute',
    height: 90,
    backgroundColor: LightColors.textPrimary,
    zIndex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingBottom: 5,
  },
  whiteKeyLabel: {
    color: LightColors.textPrimary,
    fontSize: 12,
  },
  blackKeyLabel: {
    color: LightColors.buttonText,
    fontSize: 10,
  },
  highlightedWhiteKey: {
    backgroundColor: LightColors.primary,
  },
  highlightedBlackKey: {
    backgroundColor: LightColors.primary,
  },
});

export default Piano;
