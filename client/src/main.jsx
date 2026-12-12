import React from 'react';
import ReactDOM from 'react-dom/client';
import { GoogleOAuthProvider } from '@react-oauth/google';
import App from './App.jsx';
import { GOOGLE_AUTH_CONFIGURATION_MESSAGE, googleClientId } from './config/google-auth.js';
import './styles/global.css';

if (!googleClientId) console.error(GOOGLE_AUTH_CONFIGURATION_MESSAGE);

const application = googleClientId ? (
  <GoogleOAuthProvider clientId={googleClientId}>
    <App />
  </GoogleOAuthProvider>
) : <App />;

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {application}
  </React.StrictMode>,
);
