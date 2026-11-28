import React, { useRef, useState } from 'react'
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router } from 'expo-router'

import { OnboardingArt } from '../src/components/OnboardingArt'
import { Pill } from '../src/ui/Pill'
import { AppText } from '../src/ui/Text'
import { colors, layout, radius, space, type } from '../src/ui/tokens'
import { useSession } from '../src/state/session'

const PAGES = [
  {
    eyebrow: 'How it works',
    title: 'Hide first.\nThen run.',
    body: 'One denner counts inside a small circle while everyone else finds a spot. Lock a hide circle, stay inside it, and outlast the hunt.',
  },
  {
    eyebrow: 'Location',
    title: 'Shared only\nwhile you play.',
    body: 'DEN needs your location during a game — even with the screen off — so hiders and denners stay fair. Your phone asks when a game starts. Sharing stops the moment it ends.',
  },
  {
    eyebrow: 'Alerts',
    title: 'A tap when\nit matters.',
    body: 'Notifications and haptics tell you when a denner is close, the zone moves, or you are being tracked. No account, no ads, nothing else.',
  },
] as const

export default function OnboardingScreen() {
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const [page, setPage] = useState(0)
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const markIntroSeen = useSession((s) => s.markIntroSeen)

  const finish = async () => {
    await markIntroSeen()
    router.replace('/username')
  }

  const next = () => {
    if (page >= PAGES.length - 1) {
      void finish()
      return
    }
    const target = page + 1
    setPage(target)
    scroller.current?.scrollTo({ x: target * width, animated: true })
  }

  const onScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const nextPage = Math.round(event.nativeEvent.contentOffset.x / width)
    setPage(Math.max(0, Math.min(PAGES.length - 1, nextPage)))
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <View style={styles.wordmark}>
          <AppText variant="heading" style={styles.wordmarkText}>
            DEN
          </AppText>
          <View style={styles.wordmarkDot} />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Skip introduction"
          onPress={() => void finish()}
          hitSlop={12}
        >
          <AppText variant="small" style={styles.skip}>
            Skip
          </AppText>
        </Pressable>
      </View>

      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScrollEnd}
        style={styles.pager}
        contentContainerStyle={styles.pagerContent}
      >
        {PAGES.map((item, index) => (
          <View key={item.eyebrow} style={[styles.page, { width }]}>
            <View style={styles.copy}>
              <View style={styles.eyebrowRow}>
                <View style={styles.eyebrowDot} />
                <AppText variant="small" style={styles.eyebrow}>
                  {item.eyebrow.toUpperCase()}
                </AppText>
              </View>
              <AppText variant="display" style={styles.title}>
                {item.title}
              </AppText>
              <AppText variant="body" style={styles.body}>
                {item.body}
              </AppText>
            </View>
            <OnboardingArt page={index} />
          </View>
        ))}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
        <View style={styles.dots}>
          {PAGES.map((item, index) => (
            <View
              key={item.eyebrow}
              style={[styles.dot, index === page && styles.dotActive]}
            />
          ))}
        </View>
        <Pill
          label={page === PAGES.length - 1 ? 'Choose a name' : 'Continue'}
          icon="chevronRight"
          iconPosition="right"
          size="lg"
          fullWidth
          onPress={next}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  topBar: {
    height: 56,
    paddingHorizontal: layout.screenPadding,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  wordmark: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 4,
  },
  wordmarkText: {
    letterSpacing: 2.6,
    fontSize: 18,
  },
  wordmarkDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.coral,
    marginTop: 3,
  },
  skip: {
    color: colors.muted,
    fontWeight: '600',
  },
  pager: {
    flex: 1,
  },
  pagerContent: {
    alignItems: 'stretch',
  },
  page: {
    flex: 1,
    paddingHorizontal: layout.screenPadding,
    justifyContent: 'center',
    gap: space.lg,
  },
  copy: {
    gap: space.md,
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  eyebrowDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.coral,
  },
  eyebrow: {
    fontSize: 13,
    letterSpacing: 1.5,
    fontWeight: '600',
    color: colors.muted,
  },
  title: {
    ...type.display,
    fontSize: 38,
    lineHeight: 42,
  },
  body: {
    maxWidth: 340,
    fontSize: 16,
    lineHeight: 24,
    color: colors.muted,
  },
  footer: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: space.md,
    gap: space.lg,
    backgroundColor: colors.canvas,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    height: 8,
    alignItems: 'center',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: radius.full,
    backgroundColor: colors.lineStrong,
  },
  dotActive: {
    width: 22,
    backgroundColor: colors.ink,
  },
})
