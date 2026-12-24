import { useState, useEffect, useRef } from 'react';
import QuestRepository from '../repositories/QuestRepository';
import { getTodayDateString } from '../../profile/utils/timeUtils';
import { getOrAssignGuestDailyQuests } from '../../guest/guestStore';

export const useQuests = (userId) => {
    const [quests, setQuests] = useState([]);
    const [loading, setLoading] = useState(true);

    const fetchingRef = useRef(false);

    useEffect(() => {
        if (!userId) {
            const loadLocal = () => {
                setQuests(getOrAssignGuestDailyQuests());
                setLoading(false);
            };
            loadLocal();
            if (typeof window !== 'undefined') {
                window.addEventListener('otakufy_guest_updated', loadLocal);
                return () => window.removeEventListener('otakufy_guest_updated', loadLocal);
            }
            return undefined;
        }
        if (fetchingRef.current) return undefined;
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

    return { quests, loading };
};
