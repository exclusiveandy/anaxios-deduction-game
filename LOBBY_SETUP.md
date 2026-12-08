# Lobby Mode setup (one time, about 10 minutes, free)

Lobby Mode lets players join with a code and use their own phones. It needs a free Firebase project.

1. Go to https://console.firebase.google.com and click **Add project** (name it e.g. `anaxios`). Google Analytics is not needed.
2. **Authentication** → **Get started** → **Sign-in method** → enable **Anonymous**.
3. **Realtime Database** → **Create database** → pick a location → start in **locked mode**.
4. In Realtime Database open the **Rules** tab, delete everything, paste the contents of `firebase-rules.json` from this project, then click **Publish**.
5. **Project settings** (gear icon) → **General** → copy the **Web API Key**.
   In **Realtime Database → Data** copy the database URL (looks like `https://anaxios-default-rtdb.firebaseio.com`).
6. Open `firebaseConfig.js` in the project and paste both values between the quotes.
7. Restart with `npx expo start -c`. Open **Lobby Mode (Online)** on two phones to test: create a lobby on one, join with the code on the other.

## Good to know
- It uses plain web requests, so no extra packages are needed and it runs in Expo Go.
- Phones check for updates every 2 seconds. The free Firebase plan is plenty for friends playing.
- The host's phone deals the cards. If the host closes the lobby, it is deleted for everybody. Lobbies that are never closed stay in the database; you can delete old ones in the Firebase console (Realtime Database → Data → `lobbies`).
- Reports sent by players are stored under `reportsAll` in the Realtime Database so you can review them in the console.
- Before publishing: update your Google Play **Data safety** form (see README) and use the updated `privacy-policy.html`.

# Google accounts and ratings (optional, needs a new APK)

Guests already get an online rating tied to their phone. "Sign in with Google" links that rating to a Google account so it follows the player to any phone. Skip this section and the app keeps working with guests only.

1. **Firebase → Authentication → Sign-in method → Google → Enable.** Pick a support e-mail and save. Open the Google row again and copy the **Web client ID** (under *Web SDK configuration*). Paste it into `googleWebClientId` in `firebaseConfig.js`.
2. **Firebase → Project settings → General → Your apps → Add app → Android.** Use exactly the package name in your `app.json` (`android.package`). Then add your **SHA-1 fingerprints** (Project settings → your Android app → *Add fingerprint*):
   - your EAS build key: run `eas credentials -p android` and copy the SHA-1 of the keystore used by your build profile;
   - if you also publish on Google Play: Play Console → *Test and release → App integrity → App signing* → copy the **App signing key certificate SHA-1** (and the upload key SHA-1) too.
3. **Download `google-services.json`** from the same page and put it in the project root (next to `App.js`).
4. Add the plugin and the file to `app.json`:
```json
{
  "expo": {
    "plugins": [
      "@react-native-google-signin/google-signin"
    ],
    "android": {
      "googleServicesFile": "./google-services.json"
    }
  }
}
```
   (Keep your existing plugins and android settings; just add these.)
5. Install the package and rebuild the APK: `npx expo install @react-native-google-signin/google-signin`, then `eas build --platform android --profile <your apk profile>`.
6. **Publish the new `firebase-rules.json`** (it now has a `profiles` section).

Notes
- It does not work in Expo Go — only in the built APK.
- Ratings: each phone adds its own points after a round (+10 for the town, +25 for impostors that got away), at most +50 per update, never down. A determined player could still cheat; for a cheat-proof rating you would need server code (Firebase Cloud Functions, paid plan).
- Account deletion is in the app (Lobby Mode → Delete my account). Add a web page or e-mail for deletion requests in Play Console → App content → Data safety → *Data deletion*; the updated `privacy-policy.html` explains it.
- If sign-in fails with "DEVELOPER_ERROR", the SHA-1 or package name in Firebase does not match the APK you installed.


## Update: online Werewolf, notes and team chat
- **Re-publish `firebase-rules.json`** (Realtime Database → Rules → paste → Publish). It adds the Werewolf nodes (`ww`, `prompts`, `actions`, `votes`, `notes`, `teamchat`, `graveyard`). Without it, online Werewolf will not work (Impostor keeps working).
- Notes are readable only by their owner until that player dies (then by everyone in the lobby), and are frozen at death.
- The host's phone runs the game. If the host closes the app the game pauses and resumes when they re-open the lobby.
