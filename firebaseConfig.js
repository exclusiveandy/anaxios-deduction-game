// Lobby mode (online play) uses this Firebase project. See LOBBY_SETUP.md.
// These two values are not secrets: the database rules (firebase-rules.json) protect the data.
export const FIREBASE = {
  apiKey: 'AIzaSyCTDBinsGNNyMdRIAV1EyQIU-JzARZDDwY',
  databaseURL: 'https://anaxios-deduction-game-default-rtdb.asia-southeast1.firebasedatabase.app',
  googleWebClientId: '749591433259-pudc2a3dj504b87p473hnm45thm2t1t5.apps.googleusercontent.com',   // only for "Sign in with Google": Firebase console → Authentication → Sign-in method → Google → Web SDK configuration → Web client ID
};