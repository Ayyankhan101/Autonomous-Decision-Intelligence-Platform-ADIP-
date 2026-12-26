Fonts served by the dashboard itself, so that no page loads a font from another host.

All fonts here are licensed under the SIL Open Font License 1.1. The licence texts are in this folder.
The files are the latin subsets that Google Fonts serves, downloaded once while the dashboard was prepared.
Nothing is downloaded when the dashboard runs.

  manrope-latin-var.woff2           Manrope, variable weight 400 to 800        OFL-Manrope.txt
  ibm-plex-mono-latin-400.woff2     IBM Plex Mono 400                           OFL-IBMPlex.txt
  ibm-plex-mono-latin-500.woff2     IBM Plex Mono 500                           OFL-IBMPlex.txt
  ibm-plex-mono-latin-600.woff2     IBM Plex Mono 600                           OFL-IBMPlex.txt
  ibm-plex-sans-latin-var.woff2     IBM Plex Sans, variable weight 400 to 700   OFL-IBMPlex.txt
  source-sans-3-latin-var.woff2     Source Sans 3, variable weight 400 to 700   OFL-SourceSans3.txt
  source-serif-4-latin-var.woff2    Source Serif 4, weight 500                  OFL-SourceSerif4.txt

The 3D city view (src/components/city) draws no text from a font file, so it needs none here. The older
three.js scene in src/components/city3d would fetch a default font from a content network through its <Text>
component, but nothing imports it (CommandViewport is not used), so it is not part of the build. If it is ever used again,
give each <Text> a font file from this folder (woff or ttf, not woff2).

The @font-face rules are in src/fonts.css. Manrope is used by the whole app, IBM Plex Mono by the landing page,
and the other three only by the design comparison page (/dashboard?mockups).
