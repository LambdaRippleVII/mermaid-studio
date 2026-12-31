<script lang="ts">
  import { onMount } from 'svelte'
  import { monaco, enableMermaid } from './monaco'

  type Span = { start: number; end: number; label: string }
  type Props = {
    value: string
    filename: string
    openFiles?: string[]
    highlights: Span[]
    onchange: (text: string) => void
    onselect: (ranges: Span[]) => void
    onhover?: (offset: number | null) => void
    hoverRanges?: { start: number; end: number }[]
  }
  let { value, filename, openFiles, highlights, onchange, onselect, onhover, hoverRanges = [] }: Props = $props()
  let host: HTMLDivElement
  let editor = $state.raw<monaco.editor.IStandaloneCodeEditor>()
  let marks: monaco.editor.IEditorDecorationsCollection
  let sourceMarks: monaco.editor.IEditorDecorationsCollection
  let wordMarks: monaco.editor.IEditorDecorationsCollection
  let syncing = false
  let activeFile = ''
  const models = new Map<string, monaco.editor.ITextModel>()
  const views = new Map<string, monaco.editor.ICodeEditorViewState>()
  let warning = $state('')

  export function focus() { editor?.focus() }
  export function getValue() { return editor?.getValue() ?? value }
  export function reveal(line: number, column: number, length = 0) {
    const instance = editor, model = instance?.getModel()
    if (!instance || !model) return
    const position = model.validatePosition({ lineNumber: line, column })
    const endColumn = Math.min(model.getLineMaxColumn(position.lineNumber), position.column + Math.max(0, length))
    const range = new monaco.Range(position.lineNumber, position.column, position.lineNumber, endColumn)
    instance.revealRangeInCenter(range)
    instance.setSelection(range)
    instance.focus()
  }
  export function clearSelection() {
    const cursor = editor?.getPosition()
    if (!editor || !cursor) return
    const previous = syncing
    syncing = true
    try { editor.setSelection(monaco.Selection.fromPositions(cursor)) }
    finally { syncing = previous }
  }

  onMount(() => {
    const instance = monaco.editor.create(host, {
      model: null, theme: 'diagram-paper', automaticLayout: true,
      minimap: { enabled: false }, scrollBeyondLastLine: false, wordWrap: 'on',
      fontFamily: 'Consolas, Microsoft YaHei UI, monospace', fontSize: 14, lineHeight: 24,
      lineNumbersMinChars: 3, padding: { top: 12, bottom: 12 },
      unicodeHighlight: { ambiguousCharacters: false, nonBasicASCII: false },
      'semanticHighlighting.enabled': true, fixedOverflowWidgets: true,
      quickSuggestions: true, suggestOnTriggerCharacters: true,
      find: { seedSearchStringFromSelection: 'selection', addExtraSpaceOnTop: true },
      wordBasedSuggestions: 'currentDocument',
      bracketPairColorization: { enabled: true },
      guides: { indentation: true, bracketPairs: true }
    })
    marks = instance.createDecorationsCollection()
    sourceMarks = instance.createDecorationsCollection()
    wordMarks = instance.createDecorationsCollection()
    editor = instance
    let disposed = false
    let registration: Awaited<ReturnType<typeof enableMermaid>> | undefined
    enableMermaid().then(handle => {
      if (disposed) return handle.dispose()
      registration = handle
      for (const model of models.values()) monaco.editor.setModelLanguage(model, handle.languageId)
    }).catch(() => { if (!disposed) warning = '语法服务未加载，仍可编辑源码。' })

    let lastHover: number | null = null
    function hover(offset: number | null) {
      if (offset === lastHover) return
      lastHover = offset
      onhover?.(offset)
    }
    instance.onDidChangeModel(() => hover(null))
    instance.onDidScrollChange(() => hover(null))
    instance.onDidChangeModelContent(() => {
      hover(null)
      if (!syncing) onchange(instance.getValue())
    })
    instance.onDidChangeCursorPosition(() => updateWordMarks(instance))
    instance.onMouseMove(event => {
      const model = instance.getModel(), position = event.target.position
      const word = model && position ? model.getWordAtPosition(position) : null
      hover(event.target.type === monaco.editor.MouseTargetType.CONTENT_TEXT && word && model && position ? model.getOffsetAt({ lineNumber: position.lineNumber, column: word.startColumn }) : null)
    })
    instance.onMouseLeave(() => hover(null))
    instance.onDidChangeCursorSelection(event => {
      const model = instance.getModel()
      if (syncing || !model || event.source === 'api') return
      const ranges = [event.selection, ...event.secondarySelections]
        .filter(s => !s.isEmpty())
        .map(s => ({
          start: model.getOffsetAt(s.getStartPosition()),
          end: model.getOffsetAt(s.getEndPosition()),
          label: s.startLineNumber === s.endLineNumber
            ? `第 ${s.startLineNumber} 行` : `第 ${s.startLineNumber}–${s.endLineNumber} 行`
        }))
        .sort((a,b) => a.start - b.start)
      // Plain caret movement must not reset an unrelated whole-document conversation.
      const wasSelected = event.oldSelections?.some(s => !s.isEmpty())
      if (ranges.length || wasSelected || highlights.length) onselect(ranges)
    })
    return () => {
      hover(null)
      disposed = true
      instance.dispose()
      for (const model of models.values()) model.dispose()
      models.clear(); views.clear()
      registration?.dispose()
    }
  })

  $effect(() => {
    const instance = editor
    if (!instance) return
    const text = value, name = filename
    syncing = true
    try {
      let model = models.get(name)
      if (!model) {
        model = monaco.editor.createModel(text, 'mermaid')
        model.updateOptions({ tabSize: 2, insertSpaces: true })
        models.set(name, model)
      }
      if (model !== instance.getModel()) {
        const view = instance.saveViewState()
        if (view && activeFile) views.set(activeFile, view)
        marks.clear(); sourceMarks.clear(); wordMarks.clear()
        activeFile = name
        instance.setModel(model)
        instance.updateOptions({ ariaLabel: `Mermaid 源码：${name}` })
        const restored = views.get(name)
        if (restored) instance.restoreViewState(restored)
      }
      const keep = new Set(openFiles)
      for (const [key, item] of models) {
        if (key === name || keep.has(key)) continue
        item.dispose(); models.delete(key); views.delete(key)
      }
      if (model.getValue() !== text) {
        instance.pushUndoStop()
        instance.executeEdits('external', [{ range: model.getFullModelRange(), text }])
        instance.pushUndoStop()
        clearSelection()
      }
    } finally { syncing = false }
  })

  function updateWordMarks(instance: monaco.editor.IStandaloneCodeEditor) {
    const model = instance.getModel(), position = instance.getPosition()
    const word = model && position ? model.getWordAtPosition(position) : null
    const separators = instance.getOption(monaco.editor.EditorOption.wordSeparators)
    wordMarks.set(word && model && model.getValueLength() < 1000000 ? model.findMatches(word.word, false, false, true, separators, false, 600).map(match => ({
      range: match.range, options: { className: 'editor-word-match' }
    })) : [])
  }

  $effect(() => {
    // Recreate decorations when a new document has identical highlights.
    void filename
    void value
    const instance = editor
    const model = instance?.getModel()
    if (!instance || !model) return
    const decorations = highlights
      .filter(h => h.start >= 0 && h.end > h.start && h.end <= model.getValueLength())
      .map(h => ({
        range: monaco.Range.fromPositions(model.getPositionAt(h.start), model.getPositionAt(h.end)),
        options: { className: 'diagram-highlight',
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges }
      }))
    marks.set(decorations)
    updateWordMarks(instance)
    if (decorations.length && !instance.hasTextFocus()) {
      instance.revealRangeInCenterIfOutsideViewport(decorations[0].range)
    }
  })

  $effect(() => {
    void filename
    void value
    const model = editor?.getModel()
    if (!model) return
    sourceMarks.set(hoverRanges.filter(h => h.start >= 0 && h.end > h.start && h.end <= model.getValueLength()).map(h => ({
      range: monaco.Range.fromPositions(model.getPositionAt(h.start), model.getPositionAt(h.end)),
      options: { className: 'diagram-hover-range', stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges }
    })))
  })
</script>

{#if warning}<p role="status">{warning}</p>{/if}
<div class="code-editor" bind:this={host}></div>

<style>
  .code-editor { flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
  .code-editor :global(.diagram-highlight) { background: #cde1ff99; box-shadow: inset 0 -2px #2056b6; }
  .code-editor :global(.diagram-hover-range) { background: #e5efff99; outline: 1px solid #8db6f1; }
  .code-editor :global(.editor-word-match) { background: #dce9fa; border-radius: 2px; }
  p { margin: 0; padding: 8px 12px; font-size: 13px; color: #884206; }
</style>
