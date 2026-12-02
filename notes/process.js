import lexical from "lexical";
const { $getRoot, $getNodeByKey, $isDecoratorNode } = lexical;

import { $createHtmlNode } from "./ghostNodes.js";

import {
  cleanNoteHtml,
  createNotesSection,
  getNotesHtml,
  getParagraphHtml,
  replaceTextAnchorsWithHtml,
} from "./html.js";

import footnotesSectionTemplate from "./templates/footnotesSection.js";
import referencesSectionTemplate from "./templates/referencesSection.js";

import { NOTE_ANCHOR_REGEX } from "./constants.js";

function replaceAnchorsInCard(card, footnoteMap, referenceMap) {
  const dataset = card.getDataset();
  for (const [property, value] of Object.entries(dataset)) {
    if (typeof value === "string" && value.match(NOTE_ANCHOR_REGEX)) {
      // Generated Ghost card nodes expose a setter for each property
      card[property] = replaceTextAnchorsWithHtml(value, footnoteMap, referenceMap);
    }
  }
}

export async function processPost(editor) {
  const footnoteMap = new Map();
  const referenceMap = new Map();
  const anchorLocations = new Set();
  let footnoteContentLocation;
  let referenceContentLocation;

  const editorState = editor.getEditorState();

  editorState.read(() => {
    const root = $getRoot();
    const children = root.getChildren();

    /*
      Find all note anchors in-text and mark their locations, track their IDs
      Map format:
      {
        noteContent: "Footnote here",
        index: 2              <-- index of the note as it appears by anchor
      }
    */
    let footnoteIndex = 1;
    let referenceIndex = 1;

    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      const childText = child.getTextContent();
      const matches = childText.matchAll(NOTE_ANCHOR_REGEX);

      for (let match of matches) {
        const { noteType, noteId } = match.groups;
        const map = noteType === "fn" ? footnoteMap : referenceMap;
        if (!map.has(noteId)) {
          const ind = noteType === "fn" ? footnoteIndex : referenceIndex;
          map.set(noteId, { noteContent: null, index: ind });
          if (noteType === "fn") {
            footnoteIndex += 1;
          } else {
            referenceIndex += 1;
          }
        }
        anchorLocations.add(i);
      }

      // Get the actual content of the notes, ensure anchors are 1:1 with note content
      if (childText.trim().startsWith("[fn-") || childText.trim().startsWith("[ref-")) {
        // Note location for later
        if (childText.trim().startsWith("[fn-")) {
          footnoteContentLocation = i;
        } else {
          referenceContentLocation = i;
        }

        const notes = getNotesHtml(editor, child);

        for (let note of notes) {
          const cleanNote = cleanNoteHtml(note);
          // Stray <br>s etc. mean this can sometimes not be a valid footnote. Footnotes with content but no valid
          // ID will throw; empty footnotes will just return null.
          if (cleanNote) {
            const { id, noteType, content } = cleanNote;
            const map = noteType === "fn" ? footnoteMap : referenceMap;
            if (!map.has(id)) {
              throw Error(`Found footnote with ID not referenced in article body: ${id}`);
            }
            // Any anchors within the note content are replaced later, once the body anchors have been replaced
            map.get(id)["noteContent"] = content;
          }
        }
      }
    }

    // Verify that all notes have content
    footnoteMap.forEach((fn, id) => {
      if (fn.noteContent === null) {
        throw new Error(`No note content was defined for footnote with ID ${id}`);
      }
    });
    referenceMap.forEach((ref, id) => {
      if (ref.noteContent === null) {
        throw new Error(`No note content was defined for reference with ID ${id}`);
      }
    });
  });

  await editor.update(() => {
    const root = $getRoot();
    const children = root.getChildren();

    // Substitute all text paragraphs with notes with HTML versions, swapping out the anchors with the final HTML versions
    for (let ind of anchorLocations) {
      if (ind === footnoteContentLocation || ind === referenceContentLocation) {
        // We'll get these later, otherwise it messes things up when creating those sections.
        continue;
      }
      if ($isDecoratorNode(children[ind])) {
        // Ghost cards (HTML cards containing tables, CTAs, callouts, etc.) can't be round-tripped through
        // $generateHtmlFromNodes -- e.g. the HTML card exports as a <textarea> whose content is lost. Instead,
        // swap the anchors within the card's own properties, preserving the card itself.
        replaceAnchorsInCard(children[ind], footnoteMap, referenceMap);
        continue;
      }

      const paragraphHtml = getParagraphHtml(editor, children[ind]);
      const result = replaceTextAnchorsWithHtml(paragraphHtml, footnoteMap, referenceMap);

      const node = $getNodeByKey(children[ind].getKey());
      const htmlNode = $createHtmlNode({ html: result });
      node.replace(htmlNode);
    }

    // Create the footnotes and references sections in the order they appear in the post, so that anchors within
    // note content (e.g. a reference cited in a footnote) are numbered in document order.
    const sections = [
      { location: footnoteContentLocation, map: footnoteMap, template: footnotesSectionTemplate, noteType: "footnote" },
      {
        location: referenceContentLocation,
        map: referenceMap,
        template: referencesSectionTemplate,
        noteType: "reference",
      },
    ]
      .filter((section) => section.location !== undefined)
      .sort((a, b) => a.location - b.location);

    for (const { location, map, template, noteType } of sections) {
      for (const note of map.values()) {
        note.noteContent = replaceTextAnchorsWithHtml(note.noteContent, footnoteMap, referenceMap);
      }
      const sectionHtml = createNotesSection(map, template, noteType);
      const sectionNode = $getNodeByKey(children[location].getKey());
      sectionNode.replace($createHtmlNode({ html: sectionHtml }));
    }
  });

  return editor.getEditorState();
}
