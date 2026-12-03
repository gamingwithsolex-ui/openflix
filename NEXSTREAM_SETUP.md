# NexStream integration

CINOVA now uses NexStream's documented iframe integration for full movie and TV episode playback.

## Configuration

Set these values in the server-side `.env` file:

```env
NEXSTREAM_API_KEY=your_domain_locked_nexstream_key
NEXSTREAM_BASE_URL=https://api.codespecters.com
```

Do not prefix either variable with `VITE_`. Restart the CINOVA server after changing `.env`.

## Playback routes used

- Movie: `/embed/movie/{tmdbId}?apikey={key}`
- TV episode: `/embed/tv/{tmdbId}/{season}/{episode}?apikey={key}`

The backend builds the correct embed URL from the selected TMDB ID and, for TV, the active season and episode. `TrailerPlayer.jsx` loads that URL in a responsive iframe. NexStream's own player handles the stream; CINOVA's custom HTML5/HLS player remains available for the existing JSON stream-provider fallback.

## API-key visibility

NexStream's documented iframe protocol requires the `apikey` query parameter in the iframe URL. That means the key is visible to a viewer who inspects the iframe/network request. Use a domain-restricted key and configure the allowed CINOVA domain in the NexStream dashboard. Do not reuse a broad or unrestricted secret key here.

If local testing is blocked by domain restrictions, add the local development origin through NexStream's supported domain settings, if available.

## Verification

The Node test suite includes tests for movie and TV URL construction, the configured playback route, the unconfigured fallback, and the existing stream-provider resolver.


## Movie embed fallback providers

For movie titles, CINOVA now exposes these providers in this order:

1. NexStream: `https://api.codespecters.com/embed/movie/{tmdbId}?apikey={key}`
2. VidSrc: `https://vidsrc.mov/embed/movie/{tmdbId}`
3. VidLink: `https://vidlink.pro/movie/{tmdbId}`

The player displays provider-switch buttons and a **Next server** control. TV playback continues to use the configured NexStream TV route (or the existing licensed JSON resolver); VidSrc/VidLink TV routes were not added because only movie URL formats were supplied.

### Why provider switching is manual

These providers run inside cross-origin iframes. Browser security prevents CINOVA from reading their internal player state or detecting a message such as "All servers failed to load". An iframe `load` event does not prove that the video itself is playing. CINOVA therefore provides an explicit provider switch instead of falsely claiming reliable automatic failover. A browser-level iframe error may still prevent the frame from loading, but provider-internal playback errors require the user to switch.

## Mobile and fullscreen

The embed player uses a responsive 16:9 stage, touch-sized provider controls, an explicit fullscreen button, and a CSS fullscreen fallback for browsers that do not support fullscreen on arbitrary elements. The HTML5 player also uses standard fullscreen, WebKit fullscreen events, and the iOS native-video fullscreen fallback.

## Environment file safety

The distributable ZIP intentionally excludes `.env`. Copy your own private `.env` into the project root and keep it out of shared ZIPs and source control. Use `.env.example` as the variable template. Rotate any API key that has been pasted into chat or shared in a URL.
