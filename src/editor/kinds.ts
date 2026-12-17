// The screenplay element types and their standard layout.
//
// Screenplays are set in 12pt Courier: 10 characters per inch, 6 lines per
// inch. Because the font is monospaced, every measurement below is simply a
// character count measured from the left text margin (1.5" from the page edge).

export type Kind =
  | 'scene'
  | 'action'
  | 'character'
  | 'parenthetical'
  | 'dialogue'
  | 'transition'
  | 'shot'
  | 'centered'

export interface KindSpec {
  label: string
  /** Characters from the left text margin. */
  indent: number
  /** Maximum characters per line. */
  width: number
  upper: boolean
  align: 'left' | 'right' | 'center'
  bold: boolean
}

export const KINDS: Record<Kind, KindSpec> = {
  scene: { label: 'Scene Heading', indent: 0, width: 60, upper: true, align: 'left', bold: true },
  action: { label: 'Action', indent: 0, width: 60, upper: false, align: 'left', bold: false },
  character: { label: 'Character', indent: 20, width: 38, upper: true, align: 'left', bold: false },
  parenthetical: { label: 'Parenthetical', indent: 15, width: 25, upper: false, align: 'left', bold: false },
  dialogue: { label: 'Dialogue', indent: 10, width: 35, upper: false, align: 'left', bold: false },
  transition: { label: 'Transition', indent: 40, width: 20, upper: true, align: 'right', bold: false },
  shot: { label: 'Shot', indent: 0, width: 60, upper: true, align: 'left', bold: false },
  centered: { label: 'Centered', indent: 0, width: 60, upper: false, align: 'center', bold: false },
}

export const KIND_ORDER: Kind[] = [
  'scene', 'action', 'character', 'parenthetical', 'dialogue', 'transition', 'shot', 'centered',
]

export const isKind = (value: unknown): value is Kind =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(KINDS, value)

/** Page geometry, in characters and lines. US Letter. */
export const PAGE = {
  widthCh: 85, // 8.5in
  marginLeftCh: 15, // 1.5in
  marginRightCh: 10, // 1in
  textWidthCh: 60, // 6in
  linesPerPage: 54, // 9in of text at 6 lines per inch
  marginTopLines: 6, // 1in
  marginBottomLines: 6, // 1in
}

const SPEECH: ReadonlySet<Kind> = new Set<Kind>(['character', 'parenthetical', 'dialogue'])

/**
 * Blank lines between two consecutive elements. Dialogue and parentheticals sit
 * tight under their character cue; scene headings get extra air.
 */
export function spaceBefore(prev: Kind | null, kind: Kind): number {
  if (prev === null) return 0
  if (kind === 'scene') return 2
  if ((kind === 'dialogue' || kind === 'parenthetical') && SPEECH.has(prev)) return 0
  return 1
}

/** What pressing Enter at the end of an element starts next. */
export const NEXT_ON_ENTER: Record<Kind, Kind> = {
  scene: 'action',
  action: 'action',
  character: 'dialogue',
  parenthetical: 'dialogue',
  dialogue: 'action',
  transition: 'scene',
  shot: 'action',
  centered: 'action',
}

/** Tab on an empty line cycles through the element types you are likely to want. */
export const TAB_CYCLE: Record<Kind, Kind> = {
  action: 'character',
  character: 'transition',
  transition: 'scene',
  scene: 'action',
  dialogue: 'parenthetical',
  parenthetical: 'dialogue',
  shot: 'action',
  centered: 'action',
}

export const SHIFT_TAB_CYCLE: Record<Kind, Kind> = {
  action: 'scene',
  scene: 'transition',
  transition: 'character',
  character: 'action',
  dialogue: 'parenthetical',
  parenthetical: 'dialogue',
  shot: 'action',
  centered: 'action',
}

export const SCENE_PREFIX_RE = /^(INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E\.?|INT\.?|EXT\.?|EST\.?)(?=[\s.]|$)/i

export const TIMES_OF_DAY = [
  'DAY', 'NIGHT', 'MORNING', 'EVENING', 'AFTERNOON', 'DAWN', 'DUSK', 'LATER',
  'MOMENTS LATER', 'CONTINUOUS', 'SAME TIME',
]

export const TRANSITIONS = [
  'CUT TO:', 'DISSOLVE TO:', 'SMASH CUT TO:', 'MATCH CUT TO:', 'JUMP CUT TO:', 'INTERCUT WITH:',
  'FADE IN:', 'FADE OUT.', 'FADE TO BLACK.', 'CUT TO BLACK.',
]

export const CHARACTER_EXTENSIONS = ['V.O.', 'O.S.', 'O.C.', "CONT'D"]

/** "JOHN (V.O.)" → "JOHN" */
export function characterName(text: string): string {
  return text.replace(/\s*\([^)]*\)?\s*$/g, '').replace(/\s*\^\s*$/, '').trim().toUpperCase()
}
