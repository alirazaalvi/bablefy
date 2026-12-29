# Figma translation files

In Bablefy Help, open **Translate Figma text with JSON files** to download the plugin files. Keep them together in one folder.

In the Figma desktop app, create a development plugin to get a Figma-assigned ID. Copy that `id` into the downloaded `manifest.json`, then use **Plugins → Development → Import plugin from manifest** to load it. Keep the assigned ID when updating local copies.

1. Select the text layers or frames for translation in the source design. Run **Bablefy Translation Files** and choose **Export source JSON**.
2. Open a Bablefy project that uses the JSON format. Import the file into the project's source locale. Translate and review the strings, then export flat JSON for the target locale.
3. Reopen the original design and select the same layers. Load the translated JSON in the plugin. Review the counts and choose **Apply translations**. Use Figma Undo to return the selection to its original wording or switch locales from the original layer IDs.

The plugin uses Figma layer IDs as keys. Copying layers or translating in a duplicate file with different layer IDs breaks the mapping. Hidden layers are omitted. Locked layers, layers with missing fonts and layers with mixed text styles are skipped on import. The plugin never calls Bablefy or sends Figma content over the network. The JSON files are exchanged manually.
