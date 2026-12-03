import { useCallback, useMemo, useState } from 'react';
import {
  getLikedIds,
  getMyList,
  getPreferences,
  itemKey,
  removeFromMyList,
  savePreferences,
  toggleLikedId,
  toggleMyList,
} from '../services/storageService';

export function useUserLibrary() {
  const [myList, setMyList] = useState(() => getMyList());
  const [likedIds, setLikedIds] = useState(() => getLikedIds());
  const [preferences, setPreferences] = useState(() => getPreferences());

  const myListKeys = useMemo(() => new Set(myList.map(itemKey)), [myList]);
  const likedSet = useMemo(() => new Set(likedIds), [likedIds]);

  const isSaved = useCallback(
    (item) => (item?.id ? myListKeys.has(itemKey(item)) : false),
    [myListKeys]
  );

  const isLiked = useCallback(
    (item) => (item?.id ? likedSet.has(itemKey(item)) : false),
    [likedSet]
  );

  const onToggleSave = useCallback((item) => {
    setMyList(toggleMyList(item));
  }, []);

  const onRemoveSaved = useCallback((item) => {
    setMyList(removeFromMyList(item));
  }, []);

  const onToggleLike = useCallback((item) => {
    setLikedIds(toggleLikedId(item));
  }, []);

  const onUpdatePreferences = useCallback((partial) => {
    setPreferences(savePreferences(partial));
  }, []);

  return {
    myList,
    likedIds,
    preferences,
    isSaved,
    isLiked,
    toggleSave: onToggleSave,
    removeSaved: onRemoveSaved,
    toggleLike: onToggleLike,
    updatePreferences: onUpdatePreferences,
  };
}
