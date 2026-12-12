// index.js
import './polyfill'
// Defines the watchlist background task at startup, also when Android starts the app only to run it.
import './src/features/alerts/background-task'
import 'expo-router/entry'
