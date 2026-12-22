// File location: app/screens/SearchScreen/SearchScreen.tsx
import React, { useCallback, useState, useMemo } from "react";
import {
  ActivityIndicator,
  View,
  FlatList,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  Animated,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  useWindowDimensions,
} from "react-native";
import type { DimensionValue, ViewInstance } from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { RootStackParamList } from "../../navigation/StackNavigator";
import { Ionicons } from "@expo/vector-icons";
import { SearchBar } from "../../components/SearchBar/SearchBar";
import { supabase } from "../../util/supabase";
import { useSearch } from "../../util/useSearch";
import { useTheme } from "../../contexts/ThemeContext";
import {
  clearRecentHistory,
  getRecentHistoryItems,
  getSearchRecentsEnabled,
  isRecentSearchQuery,
  logRecentSearchQuery,
  removeRecentHistoryItem,
  RecentHistoryItem,
} from "../../util/recentlyViewed";
import { getVerifiedSongsOnly, isVerifiedSong } from "../../util/preferences";
import { logSongSearch } from "../../util/api";
import SongFilterModal from "../../components/SongFilters/SongFilterModal";
import RequestSongModal from "../../components/RequestSong/RequestSongModal";
import SongRowAd from "../../components/SongRowAd/SongRowAd";
import FeaturedSongsList from "../../components/Featured/FeaturedSongsList";
import { Skeleton, SkeletonGroup } from "../../components/Skeleton/Skeleton";
import LoadingBar from "../../components/Skeleton/LoadingBar";
import { estimateVoiceProfile, FeaturedSong } from "../../util/featuredSongs";
import { calculateRangeStats } from "../../util/audioAnalysis";
import { setLoginGlow } from "../../util/loginPrompt";
import {
  isAdMarker,
  SEARCH_AD_SPACING,
  withAdSlots,
} from "../../components/SongRowAd/songListAds";
import {
  countActiveFiltersForView,
  countActiveSongInfoFilters,
  countPausedFiltersForView,
  DEFAULT_SONG_FILTERS,
  getSongFilters,
  isArtistWithinBounds,
  isSongWithinBounds,
  saveSongFilters,
  SongFilters,
} from "../../util/songFilters";

type NavigationProp = NativeStackNavigationProp<RootStackParamList, "Search">;

// Enough rows to fill a screen and leave something to scroll toward.
const MIN_VISIBLE_SONGS = 8;
// Cap on consecutive automatic page loads, so a filter that matches almost
// nothing cannot walk the entire catalogue in one go.
const MAX_AUTO_LOADS = 5;
// Below this the screen is a phone, and the Featured pill collapses to a sparkle.
const COMPACT_WIDTH = 600;
// Only caps the label's expand animation, so it has to clear the largest text size.
const FEATURED_LABEL_MAX_WIDTH = 110;
// Title / subtitle widths for the loading rows. Varied so the placeholder
// reads as a list of real names rather than a stack of identical bars.
const SKELETON_ROW_WIDTHS: [DimensionValue, DimensionValue][] = [
  ["62%", "44%"],
  ["48%", "56%"],
  ["74%", "38%"],
  ["55%", "50%"],
  ["40%", "46%"],
  ["68%", "34%"],
  ["52%", "58%"],
  ["60%", "42%"],
  ["45%", "52%"],
];
// Rows fade out as they go down, handing off to the "Loading songs..."
// indicator beneath them on a first load.
const SKELETON_FADE = [1, 0.85, 0.62, 0.38, 0.18];

// This component renders a search screen with a search bar, filter buttons, and a list of results (songs or artists):
export default function SearchScreen() {
  const navigation = useNavigation<NavigationProp>();
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"songs" | "artists">("songs");
  // Featured sits on top of the songs/artists search rather than replacing
  // `filter`, so leaving it returns to exactly the list the user was on.
  const [isFeatured, setFeatured] = useState(false);
  const { width: screenWidth } = useWindowDimensions();
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [vocalRange, setVocalRange] = useState<{ min_range: string; max_range: string; voice_type?: string | null } | null>(null);
  const [songFilters, setSongFilters] = useState<SongFilters>(DEFAULT_SONG_FILTERS);
  const [isFilterVisible, setFilterVisible] = useState(false);
  const [initialFetchDone, setInitialFetchDone] = useState(false);
  const [recentItems, setRecentItems] = useState<RecentHistoryItem[]>([]);
  const [isRecentVisible, setRecentVisible] = useState(false);
  const [searchRecentsEnabled, setSearchRecentsEnabledState] = useState(true);
  const [verifiedSongsOnly, setVerifiedSongsOnlyState] = useState(false);
  const [isAddMenuVisible, setAddMenuVisible] = useState(false);
  const [addMenuTop, setAddMenuTop] = useState(150);
  const [isRequestSongVisible, setRequestSongVisible] = useState(false);
  const addButtonRef = React.useRef<ViewInstance>(null);


  const {
    results,
    songsLoading,
    artistsLoading,
    error,
    endReachedLoading,
    hasMoreArtists,
    hasMoreSongs,
    isSongInRange,
    isArtistInRange,
    handleRefresh,
    handleLoadMore,
    handleRetry,
  } = useSearch({
    query,
    filter,
    vocalRange,
    initialFetchDone,
    setInitialFetchDone,
    trendingFirst: songFilters.trendingFirst,
    songInfoFilters: songFilters.songInfo,
    // Applied DB-side while browsing so pages come back full, instead of
    // being hollowed out by the client-side pass below.
    verifiedOnly: songFilters.verifiedOnly || verifiedSongsOnly,
  });

  // Create themed styles
  const styles = useMemo(() => createStyles(colors), [colors]);

  // Deduplicate and filter results
  const displayData = useMemo(() => {
    let filteredResults = results;

    // Apply vocal range filter if active
    if (songFilters.inRangeOnly) {
      filteredResults = filter === "songs"
        ? results.filter((item) => isSongInRange(item.vocalRange))
        : results.filter((item) => isArtistInRange(item));
    }

    if (filter === "artists" && songFilters.customRangeEnabled) {
      // Same "Chosen Range" filter as songs, judged on the artist's overall
      // range - the figure their own screen shows.
      filteredResults = filteredResults.filter((item) =>
        isArtistWithinBounds(item, songFilters.customRangeMin, songFilters.customRangeMax)
      );
    }

    if (filter === "songs") {
      // Verified-only: from the search filter popup or the global preference
      if (songFilters.verifiedOnly || verifiedSongsOnly) {
        filteredResults = filteredResults.filter((item) => isVerifiedSong(item));
      }

      // Community uploads only
      if (songFilters.userAddedOnly) {
        filteredResults = filteredResults.filter((item) => !isVerifiedSong(item));
      }

      // Chosen note range: song must fit entirely inside the picked bounds
      if (songFilters.customRangeEnabled) {
        filteredResults = filteredResults.filter((item) =>
          isSongWithinBounds(item.vocalRange, songFilters.customRangeMin, songFilters.customRangeMax)
        );
      }
    }

    // Deduplicate by ID (for songs) or name (for artists)
    const seen = new Set();
    const uniqueResults = filteredResults.filter((item) => {
      const key = filter === "songs" ? item.id : item.name;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });

    return uniqueResults;
  }, [results, filter, songFilters, verifiedSongsOnly, isSongInRange, isArtistInRange]);
  // Ads are interleaved only for rendering; the auto-fill logic below keeps
  // counting real results via displayData.
  const listData = useMemo(() => withAdSlots(displayData, SEARCH_AD_SPACING), [displayData]);
  const autoLoadCountRef = React.useRef(0);
  const [autoFillRun, setAutoFillRun] = useState(0);
  // Client-side filters can leave a fetched page with no visible rows, and
  // the auto-fill effect below only requests the next page after that render.
  // Without this, "No results found" flashed between the skeleton and the
  // real rows. Stay in the loading state while auto-fill can still run.
  const autoFillPending =
    filter === "songs" &&
    displayData.length === 0 &&
    hasMoreSongs &&
    (endReachedLoading || autoLoadCountRef.current < MAX_AUTO_LOADS);
  const isLoading = songsLoading || (filter === "artists" && artistsLoading);
  const showLoadingState = isLoading || (initialFetchDone && autoFillPending && !error);

  // A pull-to-refresh swaps the list for the skeleton like any other load,
  // which takes the native refresh spinner with it - so remember it was a
  // refresh and show a loading bar in that spot instead.
  const [isRefreshing, setIsRefreshing] = useState(false);
  const onPullRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await handleRefresh();
    } finally {
      setIsRefreshing(false);
    }
  }, [handleRefresh]);

  // Placeholder in the shape of a result card: same padding, icon and
  // in-range badge, so the list doesn't shift when the real rows arrive.
  const renderSkeletonRow = ([titleWidth, subWidth]: [DimensionValue, DimensionValue], index: number) => (
    <View
      key={index}
      style={[styles.resultItem, { backgroundColor: colors.backgroundCard, shadowColor: colors.shadow }]}
    >
      <Skeleton circle height={45} style={styles.skeletonIcon} />
      <View style={styles.resultTextContainer}>
        <Skeleton width={titleWidth} height={filter === "songs" ? 16 : 18} />
        {filter === "songs" && (
          <Skeleton width={subWidth} height={12} style={styles.skeletonSubLine} />
        )}
      </View>
      {isLoggedIn && vocalRange && <Skeleton circle height={28} style={styles.skeletonTrailing} />}
    </View>
  );

  // Auto-fill thin pages.
  //
  // "In Range" and "Chosen Range" have to be applied here rather than in the
  // query, because they compare parsed note values ("C3 - A4") that SQL
  // cannot evaluate. So a full page of 25 fetched songs can render as two
  // rows, which used to look like "no results" and left pull-to-refresh as
  // the only way to see more. Instead, keep requesting pages until there is
  // enough to actually scroll, or the data genuinely runs out.
  //
  // Bounded on purpose: a filter matching almost nothing must not spin
  // through the whole catalogue. After MAX_AUTO_LOADS the user still has
  // normal scroll-to-load-more, it just stops doing it automatically.
  // A new query or filter set is a fresh start, so allow auto-filling again.
  // autoFillRun re-runs the effect below even when the visible count stays at
  // 0, which would otherwise leave the skeleton up with nothing loading.
  React.useEffect(() => {
    autoLoadCountRef.current = 0;
    setAutoFillRun((run) => run + 1);
  }, [query, filter, songFilters]);

  React.useEffect(() => {
    if (filter !== "songs") return;
    if (isLoading || endReachedLoading || !hasMoreSongs) return;
    if (displayData.length >= MIN_VISIBLE_SONGS) return;
    if (autoLoadCountRef.current >= MAX_AUTO_LOADS) return;

    autoLoadCountRef.current += 1;
    handleLoadMore();
    // handleLoadMore is intentionally not a dependency: it is recreated on
    // every render, which would re-run this effect constantly and spend the
    // auto-load budget on renders that never actually fetched. The listed
    // deps are all stable primitives, so this runs only on real changes, and
    // endReachedLoading flipping true immediately re-runs it into the guard
    // above until the in-flight page lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayData.length, hasMoreSongs, isLoading, endReachedLoading, filter, autoFillRun]);

  const refreshRecentHistory = useCallback(async () => {
    const [items, enabled, verifiedOnly] = await Promise.all([
      getRecentHistoryItems(),
      getSearchRecentsEnabled(),
      getVerifiedSongsOnly(),
    ]);
    setRecentItems(items);
    setSearchRecentsEnabledState(enabled);
    setVerifiedSongsOnlyState(verifiedOnly);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshRecentHistory();
    }, [refreshRecentHistory])
  );

  // Load the saved search filters once on mount
  React.useEffect(() => {
    void getSongFilters().then(setSongFilters);
  }, []);

  React.useEffect(() => {
    const trimmedQuery = query.trim().replace(/\s+/g, " ");
    if (!searchRecentsEnabled || trimmedQuery.length < 2) return;

    const timeout = setTimeout(() => {
      void logRecentSearchQuery(trimmedQuery, filter).then(refreshRecentHistory);
    }, 900);

    return () => clearTimeout(timeout);
  }, [filter, query, refreshRecentHistory, searchRecentsEnabled]);

  // Fetch the user's vocal range. Returns what it found so the Featured
  // button can re-check a range the user may have just set on their profile.
  const fetchUserVocalRange = useCallback(async () => {
    try {
      const user = supabase.auth.user();
      if (!user) {
        setIsLoggedIn(false);
        setVocalRange(null);
        return null;
      }
      setIsLoggedIn(true);
      const { data, error: rangeError } = await supabase
        .from("user_vocal_ranges")
        .select("min_range, max_range, voice_type")
        .eq("user_id", user.id)
        .single();
      if (!rangeError) {
        // Keep the same object when nothing changed: a new one would re-run
        // every in-range check (and reload Featured) for nothing.
        setVocalRange((prev) =>
          prev &&
          data &&
          prev.min_range === data.min_range &&
          prev.max_range === data.max_range &&
          prev.voice_type === data.voice_type
            ? prev
            : data
        );
        return data as { min_range: string; max_range: string; voice_type?: string | null } | null;
      }
      setVocalRange(null);
      return null;
    } catch (err) {
      console.error("Error fetching vocal range:", err);
      setIsLoggedIn(false);
      return null;
    }
  }, []);

  // Fetch the user's vocal range when the component mounts
  React.useEffect(() => {
    fetchUserVocalRange();

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN") {
        setIsLoggedIn(true);
        fetchUserVocalRange();
      } else if (event === "SIGNED_OUT") {
        setIsLoggedIn(false);
        setVocalRange(null);
        setFeatured(false);
        // The in-range filter needs an account; drop it on sign-out
        setSongFilters((prev) => {
          const next = { ...prev, inRangeOnly: false };
          void saveSongFilters(next);
          return next;
        });
      }
    });
    
    return () => {
      subscription?.unsubscribe();
    };
  }, [fetchUserVocalRange]);

  // Opens the add/request dropdown anchored just below the plus button
  const handleAddPress = () => {
    addButtonRef.current?.measureInWindow((_x, y, _width, height) => {
      setAddMenuTop(y + height + 6);
      setAddMenuVisible(true);
    });
  };

  // Function to handle pressing on a song or artist:
  // navigates to the details screen for the selected song or artist
  const handlePress = (item: any) => {
    if (filter === "songs") {
      // Feeds the "Trending" filter; fire-and-forget so navigation never waits
      void logSongSearch(item.id);
      navigation.navigate("Details", {
        name: item.name,
        artist: item.artist,
        vocalRange: item.vocalRange,
        username: item.username,
      });
    } else if (filter === "artists") {
      navigation.navigate("ArtistDetails", {
        name: item.name,
      });
    }
  };

  const openRecentItem = (item: RecentHistoryItem) => {
    setRecentVisible(false);

    if (isRecentSearchQuery(item)) {
      setFeatured(false);
      setFilter(item.filter);
      setQuery(item.query);
      void logRecentSearchQuery(item.query, item.filter).then(refreshRecentHistory);
      return;
    }

    navigation.navigate("Details", {
      name: item.name,
      artist: item.artist,
      vocalRange: item.vocalRange,
      username: item.username,
    });
  };

  const handleRemoveRecentItem = async (item: RecentHistoryItem) => {
    await removeRecentHistoryItem(item);
    const remaining = await getRecentHistoryItems();
    setRecentItems(remaining);
    if (remaining.length === 0) {
      setRecentVisible(false);
    }
  };

  const handleClearRecent = () => {
    Alert.alert(
      "Clear History",
      "Remove all recently viewed songs and searches?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear",
          style: "destructive",
          onPress: async () => {
            await clearRecentHistory();
            setRecentItems([]);
            setRecentVisible(false);
          },
        },
      ],
      { cancelable: true }
    );
  };

  const hasVocalRange =
    !!vocalRange && vocalRange.min_range !== "C0" && vocalRange.max_range !== "C0";

  const voiceProfile = useMemo(
    () => (vocalRange ? estimateVoiceProfile(vocalRange.min_range, vocalRange.max_range) : null),
    [vocalRange]
  );
  const showFeatured = isFeatured && !!voiceProfile;

  // Three pills share the row between the add and filter buttons, so they
  // tighten on narrow phones (iPhone SE, small Androids) to avoid overlap.
  const pillPadding = screenWidth < 370 ? 8 : screenWidth < 400 ? 11 : 14;

  // Phones can't fit the full Featured pill beside the add and filter
  // buttons, so it stays a sparkle until it's selected. The filter button
  // steps aside at that point, which leaves room for the label.
  const isCompact = screenWidth < COMPACT_WIDTH;
  const featuredLabelVisible = !isCompact || showFeatured;
  const featuredLabelAnim = React.useRef(new Animated.Value(featuredLabelVisible ? 1 : 0)).current;

  React.useEffect(() => {
    Animated.timing(featuredLabelAnim, {
      toValue: featuredLabelVisible ? 1 : 0,
      duration: 200,
      useNativeDriver: false,
    }).start();
  }, [featuredLabelVisible, featuredLabelAnim]);

  // Featured needs an account and a saved range. The range is re-fetched
  // here when missing because this screen only loads it on mount, and the
  // user may have just set one on their profile.
  const handleFeaturedPress = async () => {
    if (showFeatured) return;
    if (!supabase.auth.user()) {
      Alert.alert(
        "✨ Featured",
        "Sign in and set a vocal range to see songs that fit your voice.",
        [
          { text: "Not now", style: "cancel" },
          {
            text: "Sign In",
            onPress: () => {
              setLoginGlow(true);
              (navigation.getParent() as any)?.navigate("Home");
            },
          },
        ]
      );
      return;
    }
    const range = voiceProfile ? vocalRange : await fetchUserVocalRange();
    if (!range || !estimateVoiceProfile(range.min_range, range.max_range)) {
      Alert.alert(
        "✨ Featured",
        "Go to your profile and set a range to see songs recommended for you.",
        [
          { text: "Not now", style: "cancel" },
          {
            text: "Go to Profile",
            onPress: () => (navigation.getParent() as any)?.navigate("Home"),
          },
        ]
      );
      return;
    }
    setFeatured(true);
  };

  // Same rule as the Profile screen: the saved voice type, or the one
  // estimated from the range when it's left on Auto.
  const userVoiceType = useMemo(() => {
    if (!vocalRange) return null;
    if (vocalRange.voice_type) return vocalRange.voice_type;
    const { classification } = calculateRangeStats(vocalRange.min_range, vocalRange.max_range);
    return classification !== "Unknown" ? classification : null;
  }, [vocalRange]);

  const handleFeaturedSongPress = ({ song, info }: FeaturedSong) => {
    // Feeds the "Trending" filter, same as opening a song from search
    void logSongSearch(song.id);
    navigation.navigate("Details", {
      name: song.name,
      artist: song.artist,
      vocalRange: song.vocalRange,
      username: song.username,
      featured: { ...info, userVoiceType },
    });
  };

  // Typing a search means the user wants search results, not Featured.
  const handleQueryChange = (text: string) => {
    setQuery(text);
    if (text.trim().length > 0) setFeatured(false);
  };

  // Badge and empty-state copy describe the CURRENT view only: in the
  // Artists view the song-only filters stay saved but do not narrow
  // anything, so counting them would blame results on filters that are not
  // running. countPausedFiltersForView is what powers the note that says so.
  const activeFilterCount = countActiveFiltersForView(songFilters, filter);
  const pausedFilterCount = countPausedFiltersForView(songFilters, filter);
  const activeSongInfoFilterCount =
    filter === "songs" ? countActiveSongInfoFilters(songFilters.songInfo) : 0;

  // Save or tap-outside from the filter popup: persist and apply
  const handleFiltersSave = (filters: SongFilters) => {
    setSongFilters(filters);
    void saveSongFilters(filters);
    setFilterVisible(false);
  };


  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={styles.searchBarContainer}>
        <SearchBar value={query} onSearch={handleQueryChange} containerStyle={styles.searchInput} />
        {searchRecentsEnabled && recentItems.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open recent songs and searches"
            style={({ pressed }) => [
              styles.recentSearchButton,
              { borderColor: colors.border, backgroundColor: colors.backgroundCard },
              pressed && { opacity: 0.7 },
            ]}
            onPress={() => setRecentVisible(true)}
          >
            <Ionicons name="time-outline" size={24} color={colors.primary} />
          </Pressable>
        )}
      </View>
      <View style={styles.filterContainer}>
        <Pressable
          ref={addButtonRef}
          style={({ pressed }) => [styles.addButton, pressed && { opacity: 0.7 }]}
          onPress={handleAddPress}
          accessibilityRole="button"
          accessibilityLabel="Add or request a song"
        >
          <Ionicons name="add-circle" size={36} color={colors.primary} />
        </Pressable>
        <View style={styles.filterButtonsWrapper}>
          <TouchableOpacity
            style={[
              styles.filterButton,
              { borderColor: colors.border, backgroundColor: colors.backgroundCard, paddingHorizontal: pillPadding },
              !showFeatured && filter === "songs" && [styles.activeFilter, { backgroundColor: colors.primary, borderColor: colors.primary }]
            ]}
            // The query carries over between the two views, so switching is
            // "show me the artists for what I just typed" rather than
            // starting the search again from nothing.
            onPress={() => {
              setFeatured(false);
              setFilter("songs");
            }}
          >
            <Text
              maxFontSizeMultiplier={1.3}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              style={[styles.filterText, { color: colors.textPrimary }, !showFeatured && filter === "songs" && { color: colors.textInverse }]}
            >
              Songs
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.filterButton,
              { borderColor: colors.border, backgroundColor: colors.backgroundCard, paddingHorizontal: pillPadding },
              !showFeatured && filter === "artists" && [styles.activeFilter, { backgroundColor: colors.primary, borderColor: colors.primary }]
            ]}
            onPress={() => {
              setFeatured(false);
              setFilter("artists");
            }}
          >
            <Text
              maxFontSizeMultiplier={1.3}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              style={[styles.filterText, { color: colors.textPrimary }, !showFeatured && filter === "artists" && { color: colors.textInverse }]}
            >
              Artists
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.filterButton,
              styles.featuredButton,
              { borderColor: colors.featured, backgroundColor: colors.backgroundCard, paddingHorizontal: isCompact ? 11 : pillPadding },
              showFeatured && { backgroundColor: colors.featured, borderColor: colors.featured }
            ]}
            onPress={() => void handleFeaturedPress()}
            accessibilityRole="button"
            accessibilityLabel="Featured songs for your voice"
            accessibilityState={{ selected: showFeatured }}
          >
            {/* An icon rather than the ✨ emoji: the emoji renders much wider
                than the text and made this pill outgrow the others. */}
            <Ionicons name="sparkles" size={isCompact ? 15 : 13} color={showFeatured ? colors.textInverse : colors.featured} />
            <Animated.View
              style={[
                styles.featuredLabel,
                {
                  opacity: featuredLabelAnim,
                  maxWidth: featuredLabelAnim.interpolate({ inputRange: [0, 1], outputRange: [0, FEATURED_LABEL_MAX_WIDTH] }),
                },
              ]}
            >
              <Text
                maxFontSizeMultiplier={1.3}
                numberOfLines={1}
                ellipsizeMode="clip"
                style={[styles.filterText, styles.featuredText, { color: colors.featured }, showFeatured && { color: colors.textInverse }]}
              >
                Featured
              </Text>
            </Animated.View>
          </TouchableOpacity>
        </View>
        {/* Search filters don't shape Featured, so the button steps aside
            there instead of looking like it does nothing. */}
        {!showFeatured && (
        <Pressable
          style={({ pressed }) => [styles.filterButtonRight, pressed && { opacity: 0.7 }]}
          onPress={() => setFilterVisible(true)}
          accessibilityRole="button"
          accessibilityLabel="Open song filters"
        >
          <Ionicons name="options" size={30} color={colors.primary} />
          {activeFilterCount > 0 && (
            <View style={[styles.filterBadge, { backgroundColor: colors.primary }]}>
              <Text style={styles.filterBadgeText}>{activeFilterCount}</Text>
            </View>
          )}
        </Pressable>
        )}
      </View>

      {showFeatured && voiceProfile && (
        <FeaturedSongsList
          profile={voiceProfile}
          verifiedOnly={verifiedSongsOnly}
          onOpenSong={handleFeaturedSongPress}
        />
      )}

      {!showFeatured && error && (
        <View style={styles.errorContainer}>
          <Text style={[styles.errorText, { color: colors.textPrimary }]}>{error}</Text>
          <TouchableOpacity onPress={handleRetry} style={[styles.retryButton, { backgroundColor: colors.lightGray }]}>
            <Text style={[styles.retryButtonText, { color: colors.textPrimary }]}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}
      {!showFeatured && !error && showLoadingState && (
        <SkeletonGroup
          label={filter === "songs" ? "Loading songs" : "Loading artists"}
          style={styles.skeletonList}
        >
          {isRefreshing ? (
            // Refresh: bar where the pull happened, full skeleton list below.
            <>
              <LoadingBar height={3} style={styles.refreshBar} />
              {SKELETON_ROW_WIDTHS.map(renderSkeletonRow)}
            </>
          ) : (
            // First load: a few rows that fade into the loading indicator.
            <>
              {SKELETON_FADE.map((opacity, index) => (
                <View key={index} style={{ opacity }}>
                  {renderSkeletonRow(SKELETON_ROW_WIDTHS[index], index)}
                </View>
              ))}
              <View style={styles.skeletonIndicator}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={[styles.loadingText, { color: colors.textPrimary }]}>
                  {filter === "songs" ? "Loading songs..." : "Loading artists..."}
                </Text>
                <LoadingBar width={140} />
              </View>
            </>
          )}
        </SkeletonGroup>
      )}
      {!showFeatured && !showLoadingState && initialFetchDone && displayData.length === 0 && !error && (
        <ScrollView
          contentContainerStyle={styles.emptyStateContainer}
          refreshControl={
            <RefreshControl
              refreshing={filter === "songs" ? songsLoading : artistsLoading}
              onRefresh={onPullRefresh}
              colors={[colors.primary]}
              tintColor={colors.primary}
            />
          }
        >
          <Ionicons name="search-outline" size={44} color={colors.textTertiary} />
          <Text style={[styles.noResultsText, { color: colors.textSecondary }]}>No results found.</Text>
          {(activeFilterCount > 0 || (filter === "songs" && verifiedSongsOnly)) && (
            <Text style={[styles.emptyStateHint, { color: colors.textTertiary }]}>
              {filter === "artists"
                ? "Artists are matched on their overall range, which is wider than any one song's - so a range filter hides them quickly. Try widening it or turning it off."
                : activeSongInfoFilterCount > 0
                  ? "Not every song has this extra info yet, which may be hiding results. Try widening your Song Info filters or turning some off."
                  : "Your active filters may be hiding songs. Try widening your range or turning some off."}
            </Text>
          )}
          <View style={styles.emptyStateButtons}>
            {(activeFilterCount > 0 || (filter === "songs" && verifiedSongsOnly)) && (
              <TouchableOpacity
                style={[styles.refreshButton, { backgroundColor: colors.backgroundCard, borderWidth: 1, borderColor: colors.border }]}
                onPress={() => setFilterVisible(true)}
              >
                <Ionicons name="options" size={18} color={colors.primary} />
                <Text style={[styles.refreshButtonText, { color: colors.primary }]}>Adjust filters</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[styles.refreshButton, { backgroundColor: colors.primary }]}
              onPress={onPullRefresh}
            >
              <Ionicons name="refresh" size={18} color={colors.buttonText} />
              <Text style={[styles.refreshButtonText, { color: colors.buttonText }]}>Try again</Text>
            </TouchableOpacity>
          </View>
          <Text style={[styles.emptyStateHint, { color: colors.textTertiary }]}>
            Pull down to refresh
          </Text>
        </ScrollView>
      )}
      {/* Says out loud what the badge no longer counts: song-only filters
          are still saved, they just do not narrow the artist list. Without
          this the artists view looks like it is ignoring the filters. */}
      {!showFeatured && filter === "artists" && pausedFilterCount > 0 && (
        <Pressable
          style={({ pressed }) => [
            styles.pausedFiltersBanner,
            { backgroundColor: colors.backgroundTertiary, borderColor: colors.border },
            pressed && { opacity: 0.7 },
          ]}
          onPress={() => setFilterVisible(true)}
          accessibilityRole="button"
          accessibilityLabel="Song-only filters are paused in the artists view. Open filters."
        >
          <Ionicons name="lock-closed" size={14} color={colors.textTertiary} />
          <Text style={[styles.pausedFiltersText, { color: colors.textSecondary }]}>
            {pausedFilterCount} song-only {pausedFilterCount === 1 ? "filter" : "filters"} paused
            here - still applied under Songs.
          </Text>
        </Pressable>
      )}
      {!showFeatured &&
        filter === "artists" &&
        !artistsLoading &&
        songFilters.inRangeOnly &&
        hasVocalRange && (
          <View style={[styles.inRangeExplanationContainer, { backgroundColor: colors.highlightAlt }]}>
            <Text style={[styles.inRangeExplanationText, { color: colors.textPrimary }]}>
              You may not have artists in your range. Keep refreshing to load more artists.
            </Text>
          </View>
        )}
      {!showFeatured && !isLoading && displayData.length > 0 && (
        <FlatList
          style={{ minHeight: '88%' }}
          contentContainerStyle={{
            paddingBottom: 90
          }}
          keyExtractor={(item) =>
            isAdMarker(item)
              ? `ad-${item.__adSlot}`
              : filter === "songs" ? `song-${item.id}` : `artist-${item.name}`
          }
          data={listData}
          renderItem={({ item }) => {
            if (isAdMarker(item)) {
              // Separate placements so switching tabs never hands one ad to
              // both lists while the old one is still unmounting.
              return <SongRowAd placement={`search-${filter}`} slot={item.__adSlot} />;
            }
            if (filter === "songs" && (!item.name || !item.artist || !item.vocalRange)) return null;
            if (filter === "artists" && !item.name) return null;
            return (
              <TouchableOpacity onPress={() => handlePress(item)}>
                <View style={[styles.resultItem, { backgroundColor: colors.backgroundCard, shadowColor: colors.shadow }]}>
                  <View style={[styles.resultIcon, { backgroundColor: colors.highlightAlt }]}>
                    <Ionicons
                      name={filter === "songs" ? "musical-notes" : "person"}
                      size={25}
                      color={colors.primary}
                    />
                  </View>
                  <View style={styles.resultTextContainer}>
                    <Text style={[styles.resultText, { color: colors.textPrimary }]}>{item.name}</Text>
                    {filter === "songs" && (
                      <Text style={[styles.resultSubText, { color: colors.textSecondary }]}>
                        {item.artist} • {item.vocalRange}
                      </Text>
                    )}
                  </View>
                  {isLoggedIn && vocalRange && (
                    <Ionicons
                      name={
                        filter === "songs"
                          ? isSongInRange(item.vocalRange)
                            ? "checkmark-circle"
                            : "close-circle"
                          : isArtistInRange(item)
                            ? "checkmark-circle"
                            : "close-circle"
                      }
                      size={31}
                      color={
                        filter === "songs"
                          ? isSongInRange(item.vocalRange)
                            ? colors.primary
                            : colors.darkGray
                          : isArtistInRange(item)
                            ? colors.primary
                            : colors.darkGray
                      }
                      style={styles.inRangeIcon}
                    />
                  )}
                </View>
              </TouchableOpacity>
            );
          }}
          ListFooterComponent={
            filter === "songs" && endReachedLoading ? (
              <SkeletonGroup label="Loading more songs">
                {SKELETON_ROW_WIDTHS.slice(0, 2).map(renderSkeletonRow)}
              </SkeletonGroup>
            ) : filter === "artists" && query.length === 0 ? (
              <View style={[styles.swipeMessageContainer, { backgroundColor: colors.lightGray }]}>
                <Text style={[styles.swipeMessageText, { color: colors.textPrimary }]}>
                  Swipe down from top to cycle artists:
                </Text>
              </View>
            ) : null
          }
          onEndReached={filter === "songs" ? handleLoadMore : null} // Disable onEndReached for artists
          onEndReachedThreshold={0.5}
          refreshControl={
            <RefreshControl
              refreshing={filter === "songs" ? songsLoading : artistsLoading}
              onRefresh={onPullRefresh}
              colors={[colors.primary]}
              tintColor={colors.primary}
            />
          }
          overScrollMode="always" // Enable overscroll on Android
          bounces={true} // overscroll on ios
        />
      )}

      {/* Add / Request song dropdown (anchored under the plus button) */}
      <Modal
        visible={isAddMenuVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setAddMenuVisible(false)}
      >
        <Pressable style={styles.addMenuBackdrop} onPress={() => setAddMenuVisible(false)}>
          <View
            style={[
              styles.addMenuContainer,
              { top: addMenuTop, backgroundColor: colors.backgroundCard, borderColor: colors.border, shadowColor: colors.shadow },
            ]}
          >
            <TouchableOpacity
              style={styles.addMenuOption}
              onPress={() => {
                setAddMenuVisible(false);
                navigation.navigate("AddSong");
              }}
              accessibilityRole="button"
              accessibilityLabel="Add a new song with its vocal range"
            >
              <Ionicons name="musical-notes-outline" size={22} color={colors.primary} />
              <View style={styles.addMenuTextContainer}>
                <Text style={[styles.addMenuTitle, { color: colors.textPrimary }]}>Add Song</Text>
                <Text style={[styles.addMenuSubtitle, { color: colors.textSecondary }]}>
                  Submit a song with its vocal range
                </Text>
              </View>
            </TouchableOpacity>
            <View style={[styles.addMenuDivider, { backgroundColor: colors.border }]} />
            <TouchableOpacity
              style={styles.addMenuOption}
              onPress={() => {
                setAddMenuVisible(false);
                setRequestSongVisible(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Request a song to be added"
            >
              <Ionicons name="send-outline" size={22} color={colors.primary} />
              <View style={styles.addMenuTextContainer}>
                <Text style={[styles.addMenuTitle, { color: colors.textPrimary }]}>Request Song</Text>
                <Text style={[styles.addMenuSubtitle, { color: colors.textSecondary }]}>
                  Ask our team to add a song for you
                </Text>
              </View>
            </TouchableOpacity>
          </View>
        </Pressable>
      </Modal>

      <RequestSongModal
        visible={isRequestSongVisible}
        onClose={() => setRequestSongVisible(false)}
      />

      <SongFilterModal
        visible={isFilterVisible}
        filters={songFilters}
        view={filter}
        isLoggedIn={isLoggedIn}
        hasVocalRange={hasVocalRange}
        onSave={handleFiltersSave}
        onCancel={() => setFilterVisible(false)}
        onRequireLogin={() => {
          setFilterVisible(false);
          (navigation.getParent() as any)?.navigate("Home");
        }}
      />

      <Modal
        visible={isRecentVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setRecentVisible(false)}
      >
        <View style={[styles.recentModalContainer, { backgroundColor: colors.overlay }]}>
          <View style={[styles.recentModalContent, { backgroundColor: colors.backgroundCard }]}>
            <View style={styles.recentModalHeader}>
              <Text style={[styles.recentModalTitle, { color: colors.textPrimary }]}>
                Recent
              </Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close recent history"
                style={styles.recentCloseIcon}
                onPress={() => setRecentVisible(false)}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <FlatList
              data={recentItems}
              keyExtractor={(item) =>
                isRecentSearchQuery(item)
                  ? `query-${item.filter}-${item.query}`
                  : `song-${item.name}-${item.artist}`
              }
              renderItem={({ item }) => {
                const isQuery = isRecentSearchQuery(item);
                return (
                  <TouchableOpacity
                    style={[styles.recentItem, { backgroundColor: colors.backgroundTertiary, borderColor: colors.border }]}
                    onPress={() => openRecentItem(item)}
                    activeOpacity={0.75}
                  >
                    <View style={[styles.recentItemIcon, { backgroundColor: colors.highlightAlt }]}>
                      <Ionicons
                        name={isQuery ? "search" : "musical-notes"}
                        size={20}
                        color={colors.primary}
                      />
                    </View>
                    <View style={styles.recentItemText}>
                      <Text
                        style={[styles.recentItemName, { color: colors.textPrimary }]}
                        numberOfLines={1}
                      >
                        {isQuery ? item.query : item.name}
                      </Text>
                      <Text
                        style={[styles.recentItemSub, { color: colors.textSecondary }]}
                        numberOfLines={1}
                      >
                        {isQuery
                          ? `Search ${item.filter}`
                          : `${item.artist} - ${item.vocalRange}`}
                      </Text>
                    </View>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={
                        isQuery
                          ? `Remove search ${item.query} from history`
                          : `Remove ${item.name} from history`
                      }
                      style={styles.recentItemDelete}
                      onPress={() => {
                        void handleRemoveRecentItem(item);
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="close-circle" size={20} color={colors.textTertiary} />
                    </TouchableOpacity>
                  </TouchableOpacity>
                );
              }}
            />

            <TouchableOpacity style={styles.recentClearButton} onPress={handleClearRecent}>
              <Text style={[styles.recentClearText, { color: colors.danger }]}>Clear History</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (colors: typeof import('../../styles/theme').LightColors) => StyleSheet.create({
  container: { flex: 1, paddingTop: 30 },
  searchBarContainer: {
    marginTop: 20,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  searchInput: {
    flex: 1,
  },
  recentSearchButton: {
    width: 46,
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  filterContainer: {
    flexDirection: "row",
    alignItems: "center",
    marginVertical: 15,
    paddingHorizontal: 16,
  },
  addButton: {
    position: "absolute",
    left: 17,
    zIndex: 10,
  },
  addMenuBackdrop: {
    flex: 1,
  },
  addMenuContainer: {
    position: "absolute",
    left: 16,
    width: 270,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 4,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 6,
  },
  addMenuOption: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 12,
  },
  addMenuTextContainer: {
    flex: 1,
  },
  addMenuTitle: {
    fontSize: 15.5,
    fontWeight: "600",
  },
  addMenuSubtitle: {
    fontSize: 12.5,
    marginTop: 2,
  },
  addMenuDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 14,
  },
  filterButtonsWrapper: {
    flexDirection: "row",
    justifyContent: "center",
    flex: 1,
    // Clear the absolutely positioned add (left) and filter (right) buttons,
    // equally on both sides so the pills stay centred on screen.
    marginHorizontal: 42,
  },
  filterButton: {
    paddingVertical: 10,
    paddingHorizontal: 24,
    marginHorizontal: 4,
    borderRadius: 20,
    borderWidth: 1,
    flexShrink: 1,
  },
  featuredButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  featuredLabel: {
    flexShrink: 1,
    overflow: "hidden",
  },
  // Spacing sits on the text, inside the clipped label, so the collapsed
  // sparkle stays centred in its pill.
  featuredText: {
    marginLeft: 4,
  },
  activeFilter: { 
    // Colors applied inline
  },
  resultItem: {
    padding: 17,
    marginVertical: 6,
    marginHorizontal: 16,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
  },
  resultTextContainer: {
    flex: 1,
  },
  resultText: {
    fontSize: 17.5,
    fontWeight: "600",
  },
  resultSubText: {
    fontSize: 13.5,
    marginTop: 3,
  },
  errorContainer: {
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 20,
  },
  errorText: {
    color: "red",
    textAlign: "center",
    marginBottom: 10,
  },
  retryButton: {
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 5,
  },
  retryButtonText: {
    fontWeight: "bold",
  },
  noResultsText: { textAlign: "center", marginVertical: 20 },
  emptyStateContainer: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 32,
  },
  emptyStateHint: {
    fontSize: 13,
    textAlign: "center",
    marginTop: 10,
  },
  emptyStateButtons: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  refreshButton: {
    flexDirection: "row",
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 8,
    alignItems: "center",
    gap: 8,
    marginTop: 12,
  },
  refreshButtonText: {
    fontSize: 16,
    fontWeight: "600",
  },
  inRangeIcon: {
    marginLeft: "auto",
  },
  resultIcon: {
    width: 45,
    height: 45,
    borderRadius: 22.5,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  // Sits inside filterButtonsWrapper, whose right edge is already inset by
  // the container's 16px padding - so right: 0 lines up with the recents
  // button above it.
  filterButtonRight: {
    position: "absolute",
    right: 16,
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 10,
  },
  filterBadge: {
    position: "absolute",
    top: 0,
    right: 0,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  filterBadgeText: {
    color: "#fff",
    fontSize: 10,
    fontWeight: "bold",
  },
  filterText: {
    fontSize: 13,
    fontWeight: "600",
    textAlign: "center",
  },
  pausedFiltersBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginHorizontal: 12,
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  pausedFiltersText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
  },
  inRangeExplanationContainer: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginBottom: 5,
  },
  inRangeExplanationText: {
    fontSize: 14,
    textAlign: "center",
  },
  skeletonList: {
    flex: 1,
    overflow: "hidden",
  },
  refreshBar: {
    marginHorizontal: 16,
    marginBottom: 8,
  },
  skeletonIndicator: {
    alignItems: "center",
    marginTop: 18,
  },
  loadingText: { textAlign: "center", marginVertical: 10 },
  skeletonIcon: {
    marginRight: 12,
  },
  skeletonSubLine: {
    marginTop: 8,
  },
  skeletonTrailing: {
    marginLeft: 12,
  },
  swipeMessageContainer: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginBottom: 5,
  },
  swipeMessageText: {
    fontSize: 14,
    textAlign: "center",
  },
  recentModalContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  recentModalContent: {
    borderRadius: 16,
    padding: 18,
    width: "90%",
    maxHeight: "72%",
  },
  recentModalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  recentModalTitle: {
    fontSize: 22,
    fontWeight: "bold",
  },
  recentCloseIcon: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  recentItem: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 10,
    borderWidth: 1,
    padding: 12,
    marginVertical: 4,
  },
  recentItemIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 10,
  },
  recentItemText: {
    flex: 1,
  },
  recentItemName: {
    fontSize: 15,
    fontWeight: "600",
  },
  recentItemSub: {
    fontSize: 12.5,
    marginTop: 2,
  },
  recentItemDelete: {
    marginLeft: 8,
    padding: 2,
  },
  recentClearButton: {
    alignItems: "center",
    paddingVertical: 10,
    marginTop: 8,
  },
  recentClearText: {
    fontSize: 14,
    fontWeight: "600",
  },
});
