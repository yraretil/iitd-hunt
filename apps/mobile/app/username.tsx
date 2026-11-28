import React, { useMemo, useRef, useState } from 'react'
import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router, useLocalSearchParams } from 'expo-router'
import {
  isValidUsername,
  MAX_USERNAME_LENGTH,
  MIN_USERNAME_LENGTH,
  USERNAME_PATTERN,
} from '@den/shared'

import { Avatar } from '../src/ui/Avatar'
import { IconButton } from '../src/ui/IconButton'
import { Pill } from '../src/ui/Pill'
import { AppText } from '../src/ui/Text'
import { colors, layout, radius, shadow, space } from '../src/ui/tokens'
import { useSession } from '../src/state/session'

export default function UsernameScreen() {
  const params = useLocalSearchParams<{ edit?: string }>()
  const editing = params.edit === '1'
  const existing = useSession((s) => s.username)
  const saveUsername = useSession((s) => s.saveUsername)
  const insets = useSafeAreaInsets()
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const [name, setName] = useState(editing ? (existing ?? '') : '')
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [focused, setFocused] = useState(true)

  const trimmed = name.trim()
  const valid = isValidUsername(trimmed)

  const error = useMemo(() => {
    if (!touched || valid) return null
    if (trimmed.length < MIN_USERNAME_LENGTH) return `At least ${MIN_USERNAME_LENGTH} characters.`
    if (trimmed.length > MAX_USERNAME_LENGTH) return `At most ${MAX_USERNAME_LENGTH} characters.`
    if (!USERNAME_PATTERN.test(trimmed)) return 'Use letters, numbers, spaces, dots, dashes or underscores.'
    return 'That name is not allowed. Try another.'
  }, [touched, trimmed, valid])

  const submit = async () => {
    if (!valid || saving) return
    setSaving(true)
    await saveUsername(trimmed)
    router.replace('/home')
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior="padding"
    >
      <View style={[styles.content, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.topBar}>
          {editing ? (
            <IconButton
              icon="back"
              accessibilityLabel="Go back"
              variant="ghost"
              onPress={() => router.back()}
            />
          ) : (
            <View style={{ width: 48 }} />
          )}
          <AppText variant="small" style={styles.step}>
            {editing ? 'Your profile' : 'One last thing'}
          </AppText>
          <View style={{ width: 48 }} />
        </View>

        <View style={styles.copy}>
          <AppText variant="title">{editing ? 'Change your name' : 'What should we\ncall you?'}</AppText>
          <AppText variant="body" style={styles.subtitle}>
            This is what other players see in the lobby and on the map.
          </AppText>
        </View>

        <View style={[styles.card, styles.cardSpacing, shadow.soft, focused && styles.cardFocused]}>
          <Avatar name={trimmed || 'DEN'} size={54} />
          <TextInput
            ref={inputRef}
            value={name}
            onChangeText={(value) => {
              setName(value)
              setTouched(true)
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onSubmitEditing={() => void submit()}
            maxLength={MAX_USERNAME_LENGTH}
            autoFocus
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="done"
            placeholder="e.g. Aanya"
            placeholderTextColor={colors.faint}
            selectionColor={colors.coral}
            style={styles.input}
            accessibilityLabel="Username"
          />
          <AppText variant="monoSmall" style={styles.counter}>
            {trimmed.length}/{MAX_USERNAME_LENGTH}
          </AppText>
        </View>

        <View style={styles.helpRow}>
          {error ? (
            <AppText variant="small" style={styles.error}>
              {error}
            </AppText>
          ) : (
            <AppText variant="small">
              {MIN_USERNAME_LENGTH}–{MAX_USERNAME_LENGTH} characters. No accounts, no email.
            </AppText>
          )}
        </View>

        <View style={styles.spacer} />

        <Pill
          label={editing ? 'Save name' : 'Start playing'}
          size="lg"
          fullWidth
          disabled={!valid}
          loading={saving}
          onPress={() => void submit()}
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
  content: {
    flex: 1,
    paddingHorizontal: layout.screenPadding,
  },
  topBar: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  step: {
    color: colors.muted,
    fontWeight: '600',
  },
  copy: {
    marginTop: space.xxl,
    gap: space.sm,
  },
  subtitle: {
    color: colors.muted,
    maxWidth: 320,
  },
  spacer: {
    flex: 1,
    minHeight: space.lg,
  },
  cardSpacing: {
    marginTop: space.xxl,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    paddingHorizontal: space.md,
    paddingVertical: 14,
    borderWidth: 1.5,
    borderColor: colors.line,
  },
  cardFocused: {
    borderColor: colors.ink,
  },
  input: {
    flex: 1,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600',
    color: colors.ink,
    paddingVertical: 8,
  },
  counter: {
    color: colors.faint,
  },
  helpRow: {
    minHeight: 34,
    paddingTop: space.sm,
  },
  error: {
    color: colors.danger,
  },
})
