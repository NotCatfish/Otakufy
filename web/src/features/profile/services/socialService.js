import SocialRepository from '../repositories/SocialRepository';

export async function fetchOutgoingWithProfiles(userId) {
  const { data } = await SocialRepository.getOutgoingRequests(userId);
  if (!data || data.length === 0) return [];
  const ids = data.map((r) => r.addressee_id);
  const { data: profiles } = await SocialRepository.getProfilesByIds(ids);
  const profileMap = Object.fromEntries((profiles || []).map((p) => [p.id, p]));
  return data.map((r) => ({ friendship_id: r.id, ...profileMap[r.addressee_id] }));
}

export async function findExactFriendMatch(rawQuery, currentUserId) {
  const q = (rawQuery || '').trim().replace(/^@/, '');
  if (!q) return { results: [], error: '' };

  const uname = q.includes('#') ? q.slice(0, q.lastIndexOf('#')).trim() : q;
  if (!uname) {
    return { results: [], error: 'Please enter a username.' };
  }

  const { data, error } = await SocialRepository.searchUserExact(uname, currentUserId);
  if (error || !data || data.length === 0) {
    return { results: [], error: 'No one with that username could be found' };
  }

  const target = data[0];
  const { data: existing } = await SocialRepository.checkFriendshipStatus(currentUserId, target.id);

  let friendship_status = null;
  if (existing && existing.length > 0) {
    friendship_status = existing[0].status === 'accepted' ? 'accepted' : 'pending';
  }

  return { results: [{ ...target, friendship_status }], error: '' };
}
