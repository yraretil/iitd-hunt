import React, { forwardRef, useCallback, useImperativeHandle, useRef } from 'react'
import {
  BottomSheetBackdrop,
  BottomSheetBackdropProps,
  BottomSheetModal,
  BottomSheetModalProvider,
  BottomSheetScrollView,
  BottomSheetView,
} from '@gorhom/bottom-sheet'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { colors, radius } from './tokens'

export { BottomSheetModalProvider }

export const sheetBackgroundStyle = {
  backgroundColor: colors.surface,
  borderRadius: radius.lg,
} as const

export const sheetHandleStyle = {
  backgroundColor: colors.lineStrong,
  width: 42,
} as const

export type SheetModalHandle = {
  present: () => void
  dismiss: () => void
}

type SheetModalProps = {
  children: React.ReactNode
  snapPoints?: Array<string | number>
  onDismiss?: () => void
  scrollable?: boolean
  contentPadding?: number
}

/**
 * Modal bottom sheet with the shared rounded surface. Content scrolls by
 * default; `scrollable={false}` is for short confirmations.
 */
export const SheetModal = forwardRef<SheetModalHandle, SheetModalProps>(function SheetModal(
  { children, snapPoints = ['62%'], onDismiss, scrollable = true, contentPadding = 20 },
  ref,
) {
  const modalRef = useRef<BottomSheetModal>(null)
  const insets = useSafeAreaInsets()

  useImperativeHandle(ref, () => ({
    present: () => modalRef.current?.present(),
    dismiss: () => modalRef.current?.dismiss(),
  }))

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        opacity={0.34}
        pressBehavior="close"
      />
    ),
    [],
  )

  const padding = {
    paddingHorizontal: contentPadding,
    paddingBottom: Math.max(insets.bottom, 20) + 20,
  }

  return (
    <BottomSheetModal
      ref={modalRef}
      snapPoints={snapPoints}
      enableDynamicSizing={false}
      backdropComponent={renderBackdrop}
      backgroundStyle={sheetBackgroundStyle}
      handleIndicatorStyle={sheetHandleStyle}
      keyboardBehavior="interactive"
      android_keyboardInputMode="adjustResize"
      onDismiss={onDismiss}
    >
      {scrollable ? (
        <BottomSheetScrollView
          contentContainerStyle={padding}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </BottomSheetScrollView>
      ) : (
        <BottomSheetView style={padding}>{children}</BottomSheetView>
      )}
    </BottomSheetModal>
  )
})
