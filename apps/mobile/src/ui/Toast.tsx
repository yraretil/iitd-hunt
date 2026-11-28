import React, { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { create } from 'zustand'

import { Icon, IconName } from './Icon'
import { AppText } from './Text'
import { colors, radius, shadow, space } from './tokens'

type ToastTone = 'default' | 'success' | 'warn' | 'error'

type ToastItem = {
  id: number
  message: string
  tone: ToastTone
}

type ToastStore = {
  toast: ToastItem | null
  push: (message: string, tone: ToastTone) => void
  clear: (id: number) => void
}

const useToastStore = create<ToastStore>((set) => ({
  toast: null,
  push: (message, tone) => set({ toast: { id: Date.now(), message, tone } }),
  clear: (id) =>
    set((state) => (state.toast?.id === id ? { toast: null } : {})),
}))

/** Fire a transient message from any screen or store action. */
export function showToast(message: string, tone: ToastTone = 'default') {
  useToastStore.getState().push(message, tone)
}

const toneStyle: Record<ToastTone, { bg: string; fg: string; icon: IconName }> = {
  default: { bg: colors.ink, fg: colors.white, icon: 'radio' },
  success: { bg: colors.ink, fg: colors.white, icon: 'check' },
  warn: { bg: colors.ink, fg: colors.white, icon: 'alert' },
  error: { bg: colors.danger, fg: colors.white, icon: 'alert' },
}

export function ToastHost() {
  const toast = useToastStore((s) => s.toast)
  const clear = useToastStore((s) => s.clear)
  const insets = useSafeAreaInsets()

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => clear(toast.id), 2800)
    return () => clearTimeout(timer)
  }, [clear, toast])

  if (!toast) return null
  const tone = toneStyle[toast.tone]

  return (
    <View pointerEvents="none" style={[styles.host, { top: insets.top + 8 }]}>
      <Animated.View
        key={toast.id}
        entering={FadeInUp.duration(180)}
        exiting={FadeOutUp.duration(160)}
        style={[styles.toast, { backgroundColor: tone.bg }]}
      >
        <Icon name={tone.icon} size={17} color={tone.fg} />
        <AppText variant="small" color={tone.fg} style={styles.text} numberOfLines={2}>
          {toast.message}
        </AppText>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: space.xl,
    zIndex: 100,
    elevation: 100,
  },
  toast: {
    maxWidth: 520,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: radius.full,
    ...shadow.floating,
  },
  text: {
    flexShrink: 1,
    color: colors.white,
    fontWeight: '500',
  },
})
