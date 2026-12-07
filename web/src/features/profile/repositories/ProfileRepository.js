import BaseRepository from '../../core/repositories/BaseRepository';

class ProfileRepository extends BaseRepository {
  constructor() {
    super('profiles');
  }

  /**
   * Upload an avatar image to the 'avatars' storage bucket.
   * @param {string} filePath 
   * @param {Blob | File} file 
   * @param {string} [contentType]
   * @returns {Promise<{data: any, error: any}>}
   */
  async uploadAvatar(filePath, file, contentType) {
    return this.client.storage
      .from('avatars')
      .upload(filePath, file, {
        contentType: contentType || file.type || 'image/webp',
        upsert: true
      });
  }

  /**
   * Get the public URL for an avatar.
   * @param {string} filePath 
   * @returns {string} publicUrl
   */
  getAvatarPublicUrl(filePath) {
    const { data } = this.client.storage
      .from('avatars')
      .getPublicUrl(filePath);
    return data.publicUrl;
  }

  /**
   * Remove an avatar file from the 'avatars' bucket using its public URL or storage path.
   * @param {string | null} avatarUrlOrPath
   * @returns {Promise<{data: any, error: any}>}
   */
  async removeAvatarFile(avatarUrlOrPath) {
    if (!avatarUrlOrPath) return { data: null, error: null };
    const marker = '/storage/v1/object/public/avatars/';
    const idx = avatarUrlOrPath.indexOf(marker);
    const storagePath = idx !== -1 ? avatarUrlOrPath.slice(idx + marker.length).split('?')[0] : avatarUrlOrPath;
    if (!storagePath) return { data: null, error: null };
    return this.client.storage.from('avatars').remove([storagePath]);
  }
}

export default new ProfileRepository();
