import type { ScrollViewProps } from 'react-native';
import { FeedTabs } from '@/features/feed/FeedScreen';

export function HomeFeedOverview(props: {
  active: boolean; onScroll: ScrollViewProps['onScroll']; bottomPadding: number;
}) {
  return <FeedTabs {...props} />;
}
