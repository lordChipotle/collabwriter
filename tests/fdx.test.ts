// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { parseFdx, serializeFdx } from '../src/formats/fdx'
import { type ScriptData, runsText } from '../src/formats/model'

const SAMPLE = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<FinalDraft DocumentType="Script" Template="No" Version="5">
  <Content>
    <Paragraph Type="Scene Heading"><Text>INT. LAB - NIGHT</Text></Paragraph>
    <Paragraph Type="Action"><Text>Dr. Ray flips a </Text><Text Style="Bold+Underline">big</Text><Text> switch &amp; waits.</Text></Paragraph>
    <Paragraph Type="Action"><Text></Text></Paragraph>
    <Paragraph>
      <DualDialogue>
        <Paragraph Type="Character"><Text>Ray</Text></Paragraph>
        <Paragraph Type="Parenthetical"><Text>(to himself)</Text></Paragraph>
        <Paragraph Type="Dialogue"><Text Style="Italic">Come on.</Text></Paragraph>
      </DualDialogue>
    </Paragraph>
    <Paragraph Type="Transition"><Text>CUT TO:</Text></Paragraph>
    <Paragraph Alignment="Center" Type="Action"><Text>THE END</Text></Paragraph>
  </Content>
  <TitlePage>
    <Content>
      <Paragraph Alignment="Center"><Text>THE SWITCH</Text></Paragraph>
      <Paragraph Alignment="Center"><Text>Written by</Text></Paragraph>
      <Paragraph Alignment="Center"><Text>A. Writer</Text></Paragraph>
    </Content>
  </TitlePage>
</FinalDraft>`

describe('parseFdx', () => {
  const script = parseFdx(SAMPLE)

  it('reads elements, including dual dialogue, and skips blanks', () => {
    expect(script.lines.map((l) => [l.kind, runsText(l.runs)])).toEqual([
      ['scene', 'INT. LAB - NIGHT'],
      ['action', 'Dr. Ray flips a big switch & waits.'],
      ['character', 'RAY'],
      ['parenthetical', '(to himself)'],
      ['dialogue', 'Come on.'],
      ['transition', 'CUT TO:'],
      ['centered', 'THE END'],
    ])
  })

  it('reads text styles', () => {
    expect(script.lines[1].runs[1]).toEqual({ text: 'big', bold: true, underline: true })
    expect(script.lines[4].runs[0]).toEqual({ text: 'Come on.', italic: true })
  })

  it('reads the title page', () => {
    expect(script.titlePage).toMatchObject({ title: 'THE SWITCH', credit: 'Written by', author: 'A. Writer' })
  })

  it('rejects files that are not FDX', () => {
    expect(() => parseFdx('<html><body>nope</body></html>')).toThrow()
    expect(() => parseFdx('not xml at all')).toThrow()
  })
})

describe('serializeFdx', () => {
  it('round-trips the script body', () => {
    const data: ScriptData = { ...parseFdx(SAMPLE) }
    const again = parseFdx(serializeFdx(data))
    expect(again.lines).toEqual(data.lines)
    expect(again.titlePage).toMatchObject({ title: 'THE SWITCH', author: 'A. Writer' })
  })

  it('escapes markup characters', () => {
    const xml = serializeFdx({
      titlePage: { title: '', credit: '', author: '', source: '', draftDate: '', contact: '', copyright: '' },
      lines: [{ kind: 'action', runs: [{ text: 'a < b && "c" > d' }] }],
    })
    expect(xml).toContain('a &lt; b &amp;&amp; &quot;c&quot; &gt; d')
    expect(runsText(parseFdx(xml).lines[0].runs)).toBe('a < b && "c" > d')
  })
})
