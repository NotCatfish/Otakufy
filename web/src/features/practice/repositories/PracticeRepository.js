import BaseRepository from '../../core/repositories/BaseRepository';

class PracticeRepository extends BaseRepository {
  constructor() {
    super('srs_reviews');
  }

  /**
   * Start a quiz session
   * @param {number} finalAmount
   * @param {string} [category='random']
   * @returns {Promise<{data: any, error: any}>}
   */
  async startQuizSession(finalAmount, category = 'random') {
    return this.client.rpc('start_quiz_session', {
      p_card_amount: finalAmount,
      p_category: category || 'random',
    });
  }
}

export default new PracticeRepository();
