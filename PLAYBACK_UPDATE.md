# CINOVA playback update

## Install and run

1. Extract the project.
2. Copy `.env.example` to `.env`.
3. Add your own current TMDB and NexStream credentials to `.env` (server-side variables only).
4. Run `npm install`.
5. Run `npm test`.
6. Run `npm run dev`.

## Movie provider order

NexStream is primary when configured. VidSrc and VidLink are available as movie-only fallbacks in the player. Use the server buttons or **Next server** to switch if a provider's own player reports that all of its servers failed.

The supplied VidSrc and VidLink URL formats were movie routes only. TV playback therefore remains on NexStream's TV route or the existing configured stream resolver.

## Fullscreen and mobile

The embed player has a responsive 16:9 stage, touch-sized provider buttons and a fullscreen control. The HTML5 HLS/MP4 player now includes standard and WebKit/iOS fullscreen handling.

## Security

`.env` is intentionally not included in this ZIP. Do not reuse an API key that has been pasted into chat or shared in a URL; rotate it with the provider and place the replacement only in your local `.env`.
