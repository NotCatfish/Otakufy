import DictionaryClient from '@/features/dictionary/components/DictionaryClient';
import { getInitialDictionaryPreview } from '@/lib/dictionaryServer';

export const revalidate = 86400;

export default async function DictionaryPage() {
  const initialItems = await getInitialDictionaryPreview(24);
  return <DictionaryClient initialItems={initialItems} />;
}
