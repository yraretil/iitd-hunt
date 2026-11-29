import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import * as Clipboard from 'expo-clipboard'
import { LOBBY_CODE_ALPHABET, LOBBY_CODE_LENGTH } from '@den/shared'

import { useNetStore } from '../src/net/store'
import { IconButton } from '../src/ui/IconButton'
import { Pill } from '../src/ui/Pill'
import { AppText } from '../src/ui/Text'
import { showToast } from '../src/ui/Toast'
import { colors, layout, radius, shadow, space } from '../src/ui/tokens'

export function normaliseCode(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .split('')
    .filter((char) => LOBBY_CODE_ALPHABET.includes(char))
    .slice(0, LOBBY_CODE_LENGTH)
    .join('')
}

export default function JoinScreen() {
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const status = useNetStore((s) => s.status)
  const joinLobby = useNetStore((s) => s.joinLobby)
  const lastError = useNetStore((s) => s.lastError)
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const submittedAt = useRef(0)
  const [code, setCode] = useState('')
  const [submitted, setSubmitted] = useState(false)

  const complete = code.length === LOBBY_CODE_LENGTH
  const boxSize = useMemo(
    () => Math.floor((Math.min(width, 480) - layout.screenPadding * 2 - 5 * 8) / 6),
    [width],
  )

  // A rejected join must release the spinner. Without this, a "game started"
  // or "not found" error leaves the button loading forever.
  useEffect(() => {
    if (!submitted) return
    if (lastError && lastError.at >= submittedAt.current) setSubmitted(false)
    const timer = setTimeout(() => setSubmitted(false), 6000)
    return () => clearTimeout(timer)
  }, [lastError, submitted])

  const join = () => {
    if (!complete || submitted) return
    submittedAt.current = Date.now()
    setSubmitted(true)
    const ok = joinLobby(code)
    if (!ok) {
      setSubmitted(false)
      return
    }
    router.push('/lobby?joining=1')
  }

  const paste = async () => {
    try {
      const text = await Clipboard.getStringAsync()
      const next = normaliseCode(text)
      if (!next) {
        showToast('No lobby code on the clipboard', 'warn')
        return
      }
      setCode(next)
      inputRef.current?.focus()
    } catch {
      showToast('Could not read the clipboard', 'warn')
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior="padding"
    >
      <View style={{ flex: 1, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 16 }}>
        <View style={styles.topBar}>
          <IconButton
            icon="back"
            accessibilityLabel="Go back"
            variant="ghost"
            onPress={() => router.back()}
          />
          <AppText variant="small" style={styles.topLabel}>
            Join a game
          </AppText>
          <View style={{ width: 48 }} />
        </View>

        <View style={styles.copy}>
          <AppText variant="title">Enter the code</AppText>
          <AppText variant="body" style={styles.subtitle}>
            Ask the host for their 6-character code. It skips 0, O, 1, I and L so it is easy to read out.
          </AppText>
        </View>

        <Pressable
          accessibilityRole="none"
          onPress={() => inputRef.current?.focus()}
          style={styles.boxRow}
        >
          {Array.from({ length: LOBBY_CODE_LENGTH }).map((_, index) => {
            const char = code[index]
            const active = index === Math.min(code.length, LOBBY_CODE_LENGTH - 1) && !complete
            return (
              <View
                key={index}
                style={[
                  styles.box,
                  { width: boxSize, height: boxSize * 1.42 },
                  char ? styles.boxFilled : null,
                  active ? styles.boxActive : null,
                ]}
              >
                <AppText
                  variant="monoLarge"
                  style={[styles.boxChar, !char && styles.boxPlaceholder]}
                >
                  {char ?? '·'}
                </AppText>
              </View>
            )
          })}
          <TextInput
            ref={inputRef}
            value={code}
            onChangeText={(value) => setCode(normaliseCode(value))}
            maxLength={LOBBY_CODE_LENGTH}
            autoFocus
            autoCapitalize="characters"
            autoCorrect={false}
            caretHidden
            keyboardType="default"
            textContentType="oneTimeCode"
            style={styles.hiddenInput}
            accessibilityLabel="Six character lobby code"
            onSubmitEditing={join}
            blurOnSubmit={false}
          />
        </Pressable>

        <View style={styles.codeMeta}>
          <AppText variant="small">
            {code.length}/{LOBBY_CODE_LENGTH}
          </AppText>
          <Pressable accessibilityRole="button" onPress={() => void paste()} hitSlop={10}>
            <AppText variant="small" style={styles.paste}>
              Paste
            </AppText>
          </Pressable>
        </View>

        {status !== 'open' ? (
          <View style={styles.banner}>
            <AppText variant="small" style={styles.bannerText}>
              {status === 'reconnecting' || status === 'connecting'
                ? 'Connecting to the server. Your code will work as soon as we are back.'
                : 'You are offline. Reconnect before joining a game.'}
            </AppText>
          </View>
        ) : null}

        <View style={styles.spacer} />

        <Pill
          label="Join game"
          icon="arrowUpRight"
          iconPosition="right"
          size="lg"
          fullWidth
          disabled={!complete || status !== 'open'}
          loading={submitted}
          onPress={join}
          style={styles.joinButton}
        />
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  topBar: {
    height: 48,
    paddingHorizontal: layout.screenPadding,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topLabel: {
    fontWeight: '600',
    color: colors.muted,
  },
  copy: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: space.xxl,
    gap: space.sm,
  },
  subtitle: {
    color: colors.muted,
    maxWidth: 340,
  },
  boxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: space.xxxl,
    paddingHorizontal: layout.screenPadding,
  },
  box: {
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.line,
    ...shadow.soft,
  },
  boxFilled: {
    borderColor: colors.lineStrong,
  },
  boxActive: {
    borderColor: colors.ink,
  },
  boxChar: {
    fontSize: 30,
    lineHeight: 36,
  },
  boxPlaceholder: {
    color: colors.faint,
  },
  hiddenInput: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    opacity: 0.01,
    color: 'transparent',
  },
  codeMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: layout.screenPadding + 4,
    paddingTop: space.sm,
  },
  paste: {
    color: colors.ink,
    fontWeight: '600',
  },
  banner: {
    marginHorizontal: layout.screenPadding,
    marginTop: space.xl,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: 10,
  },
  bannerText: { color: colors.muted },
  joinButton: { marginHorizontal: layout.screenPadding },
  spacer: { flex: 1, minHeight: space.xl },
})
