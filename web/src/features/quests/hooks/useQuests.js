import { useState, useEffect, useRef } from 'react';
import QuestRepository from '../repositories/QuestRepository';
import { calculateLevelStats } from '../../profile/utils/levelUtils';
import { getTodayDateString } from '../../profile/utils/timeUtils';

export const useQuests = (userId) => {
    const [quests, setQuests] = useState([]);
    const [loading, setLoading] = useState(true);

    const fetchingRef = useRef(false);

    useEffect(() => {
        if (!userId || fetchingRef.current) return;
        fetchingRef.current = true;
        
        const fetchOrAssignQuests = async () => {
            setLoading(true);
            const today = getTodayDateString();
            
            // 1. Fetch today's assigned quests
            const { data: activeQuests, error } = await QuestRepository.getActiveQuestsForDate(userId, today);

            if (error) {
                console.error("Error fetching quests:", error);
                setLoading(false);
                fetchingRef.current = false;
                return;
            }

            if (activeQuests && activeQuests.length > 0) {
                setQuests(activeQuests);
            } else {
                // 2. Server-side assign new quests if none exist for today
                const { error: assignErr } = await QuestRepository.assignDailyQuests(today);

                if (!assignErr) {
                    const { data: newlyAssigned } = await QuestRepository.getActiveQuestsForDate(userId, today);
                    if (newlyAssigned) setQuests(newlyAssigned);
                } else {
                    console.error("Error assigning daily quests:", assignErr);
                }
            }
            setLoading(false);
            // intentionally leaving fetchingRef.current = true so strict mode doesn't re-run in same mount cycle
        };

        fetchOrAssignQuests();
    }, [userId]);

    const claimReward = async (activeQuestId, xpReward) => {
        const { data, error } = await QuestRepository.claimReward(activeQuestId);
            
        if (!error && data?.success) {
            setQuests(quests.map(q => q.id === activeQuestId ? { ...q, is_claimed: true } : q));
            // Reload page to instantly update top level XP and level bar
            window.location.reload(); 
        } else if (data?.error) {
            console.error("Reward claim failed:", data.error);
        }
    };

    return { quests, loading, claimReward };
};
