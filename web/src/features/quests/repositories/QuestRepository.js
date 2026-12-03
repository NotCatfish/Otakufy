import BaseRepository from '../../core/repositories/BaseRepository';

class QuestRepository extends BaseRepository {
  constructor() {
    super('user_active_quests');
  }

  /**
   * Fetch a user's active quests for a specific date, including the pool details.
   * @param {string} userId 
   * @param {string} dateString 
   * @returns {Promise<{data: any, error: any}>}
   */
  async getActiveQuestsForDate(userId, dateString) {
    return this.client
      .from(this.tableName)
      .select(`
        id, current_progress, is_completed, is_claimed,
        daily_quests_pool ( id, title, description, target_amount, xp_reward, difficulty )
      `)
      .eq('user_id', userId)
      .eq('assigned_date', dateString);
  }
  
  /**
   * Server-side assign daily quests if none exist for the date.
   * @param {string} dateString
   * @returns {Promise<{data: any, error: any}>}
   */
  async assignDailyQuests(dateString) {
    return this.client.rpc('assign_daily_quests', {
      p_assigned_date: dateString,
    });
  }

  /**
   * Server-side record quest progress after a completed quiz session.
   * @param {Object} params
   * @returns {Promise<{data: any, error: any}>}
   */
  async recordQuestProgress({ assignedDate, category, correctCount, maxStreak, queueLength, sessionId }) {
    return this.client.rpc('record_quest_progress', {
      p_assigned_date: assignedDate,
      p_category: category || '',
      p_correct_count: correctCount || 0,
      p_max_streak: maxStreak || 0,
      p_queue_length: queueLength || 1,
      p_session_id: sessionId,
    });
  }

  /**
   * Claim the reward for a completed quest using the secure RPC.
   * @param {string} activeQuestId 
   * @returns {Promise<{data: any, error: any}>}
   */
  async claimReward(activeQuestId) {
    return this.client.rpc('claim_quest_reward', {
      p_active_quest_id: activeQuestId
    });
  }
}

export default new QuestRepository();
