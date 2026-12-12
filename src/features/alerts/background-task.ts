import * as BackgroundTask from 'expo-background-task'
import * as TaskManager from 'expo-task-manager'

import { checkWatchlist } from './alerts'
import { alertsEnabled } from './alerts-store'

// Background re-check of the watchlist. Android runs it through WorkManager, at most every 15 minutes
// (the system decides the exact time). This file is imported from index.js so the task is defined
// even when Android starts the app only to run it.
export const WATCHLIST_TASK = 'token-scout-watchlist-check'
const INTERVAL_MINUTES = 15

TaskManager.defineTask(WATCHLIST_TASK, async () => {
  try {
    if (!alertsEnabled.get()) return BackgroundTask.BackgroundTaskResult.Success
    await checkWatchlist()
    return BackgroundTask.BackgroundTaskResult.Success
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed
  }
})

export async function syncWatchlistTask(enabled: boolean) {
  try {
    const registered = await TaskManager.isTaskRegisteredAsync(WATCHLIST_TASK)
    if (enabled && !registered) {
      const status = await BackgroundTask.getStatusAsync()
      if (status !== BackgroundTask.BackgroundTaskStatus.Available) return
      await BackgroundTask.registerTaskAsync(WATCHLIST_TASK, { minimumInterval: INTERVAL_MINUTES })
    } else if (!enabled && registered) {
      await BackgroundTask.unregisterTaskAsync(WATCHLIST_TASK)
    }
  } catch {
    // background work unavailable on this device: manual re-check still alerts
  }
}
