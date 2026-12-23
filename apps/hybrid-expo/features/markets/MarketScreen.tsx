/**
 * MarketScreen — the one shared market detail screen (#651).
 *
 * Pure refactor: top bar, price row, range strip + news toggle, reserved RSI
 * slot, news rail, position rows and the pinned action bar are identical for
 * Phoenix, Pacifica, Polymarket and Meteora. Only `chartBody` is venue-swapped.
 * The action bar opens a sheet over the screen (chart still visible behind);
 * its contents carry the venue's moved order form until C (#652) lands.
 */

import { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { semantic, tokens } from '@/theme';
import { RsiPane, useRsiPaneOpen } from '@/features/charts';
import type { MarketDetailActionBarVM, MarketDetailViewModel } from '@/features/markets/detail-view-model';
import {
  NewsRailSection,
  PinnedActionBarSection,
  PositionRowsSection,
  PriceRowSection,
  RangeNewsStrip,
  TopBarSection,
} from '@/features/markets/detail-sections';

export interface MarketScreenProps {
  vm: MarketDetailViewModel;
  /** Fallback connect handler when the venue VM does not carry one. */
  onConnect?: () => void;
  /** Pull-to-refresh wiring for venues that had it (Meteora). */
  refreshing?: boolean;
  onRefresh?: () => void;
  refreshEnabled?: boolean;
  onSheetVisibilityChange?: (open: boolean) => void;
  /** A venue can lock dismissal while signing or clear a finished review. */
  onSheetDismiss?: (() => void) | false;
}

export function MarketScreen({ vm, onConnect, refreshing, onRefresh, refreshEnabled = true, onSheetVisibilityChange, onSheetDismiss }: MarketScreenProps) {
  const insets = useSafeAreaInsets();
  const [sheetOpen, setSheetOpen] = useState(false);
  useEffect(() => { onSheetVisibilityChange?.(sheetOpen); }, [onSheetVisibilityChange, sheetOpen]);
  // RSI pane open/closed choice is remembered across markets and sessions (#656).
  const { open: rsiOpen, setOpen: setRsiPaneOpen } = useRsiPaneOpen();

  useEffect(() => {
    if (sheetOpen && vm.actionSheet == null) setSheetOpen(false);
  }, [sheetOpen, vm.actionSheet]);

  const openTradeSheet = () => setSheetOpen(true);
  const dismiss = () => {
    if (onSheetDismiss === false) return;
    onSheetDismiss?.();
    setSheetOpen(false);
  };
  const connectHandler = vm.actionBar.onConnect ?? onConnect;
  /** Bar buttons open the sheet; a venue-supplied handler runs first unless the button opts out. */
  const composeOpenSheet = (first?: () => void, opensSheet = true) => {
    if (!opensSheet) return first;
    return () => {
      first?.();
      openTradeSheet();
    };
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? (
          <RefreshControl refreshing={refreshing ?? false} enabled={refreshEnabled} onRefresh={onRefresh} tintColor={semantic.text.accent} colors={[semantic.text.accent]} />
        ) : undefined}
      >
        <TopBarSection vm={vm.topBar} />
        {vm.priceRow ? <PriceRowSection vm={vm.priceRow} /> : null}
        {vm.notice}
        {vm.chartBody}
        <RangeNewsStrip vm={vm.range} />
        <RsiPane data={vm.rsi} open={rsiOpen} onToggleOpen={() => setRsiPaneOpen(!rsiOpen)} />
        <NewsRailSection stories={vm.newsStories} />
        {vm.positionsBody ?? (
          <PositionRowsSection title={vm.positionsTitle} rows={vm.positionRows} footer={vm.positionsMessage} />
        )}
      </ScrollView>

      <PinnedActionBarSection
        vm={
          vm.actionBar.connected
            ? {
                ...vm.actionBar,
                buttons: vm.actionBar.buttons.map((button) => ({
                  ...button,
                  onPress: composeOpenSheet(button.onPress, button.opensSheet),
                })) as MarketDetailActionBarVM['buttons'],
              }
            : { ...vm.actionBar, onConnect: connectHandler }
        }
      />

      <MarketActionSheet visible={sheetOpen && vm.actionSheet != null} dismiss={dismiss}>
        {vm.actionSheet}
      </MarketActionSheet>
    </View>
  );
}

export function MarketActionSheet({ visible, dismiss, children }: {
  visible: boolean;
  dismiss: () => void;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      presentationStyle="overFullScreen"
      statusBarTranslucent
      onRequestClose={dismiss}
    >
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.sheetBackdrop}>
        <Pressable style={styles.sheetSpacer} onPress={dismiss} />
        <View style={[styles.sheetPanel, { paddingBottom: insets.bottom + tokens.spacing.lg }]}>
          <View style={styles.sheetHandle} />
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: semantic.background.screen,
  },
  scrollContent: {
    gap: tokens.spacing.sm,
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'transparent',
  },
  sheetSpacer: {
    flex: 1,
  },
  sheetPanel: {
    backgroundColor: semantic.background.surfaceRaised,
    borderTopLeftRadius: tokens.spacing.lg,
    borderTopRightRadius: tokens.spacing.lg,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: semantic.border.muted,
    paddingTop: tokens.spacing.sm,
    paddingHorizontal: tokens.spacing.md,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 44,
    height: 4,
    borderRadius: tokens.radius.full,
    backgroundColor: semantic.border.muted,
    marginBottom: tokens.spacing.sm,
  },
});
