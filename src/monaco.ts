/// <reference types="vite/client" />
// Load translations before any code that constructs menu or command labels.
import 'monaco-editor/nls/lang/zh-cn.js'
import * as monaco from 'monaco-editor/editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import { registerMermaid } from '@mermaid-js/language-service-monaco'

const mermaidKeywords = ['flowchart','graph','sequenceDiagram','classDiagram','stateDiagram-v2','erDiagram','journey','gantt','pie','quadrantChart','requirementDiagram','gitGraph','mindmap','timeline','sankey-beta','xychart-beta','block-beta','architecture-beta','subgraph','end','participant','actor','Note','loop','alt','opt','par','rect','class','style','linkStyle','click','direction','TB','TD','BT','LR','RL']
const keywordSet = new Set(mermaidKeywords)
monaco.languages.registerCompletionItemProvider('mermaid', {
  triggerCharacters: [' ', '-', '[', '{', ':'],
  provideCompletionItems(model, position) {
    const word = model.getWordUntilPosition(position)
    const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn)
    const declared = new Set<string>()
    // Include bare endpoints, sequence participants and declarations without a label.
    const pattern = /[\p{L}_$][\p{L}\p{N}_$]*(?:[.-][\p{L}\p{N}_$]+)*/gu
    const windowStart = Math.max(1, position.lineNumber - 2000)
    const end = Math.min(model.getLineCount(), windowStart + 4000)
    for (let line = windowStart; line <= end && declared.size < 500; line++) {
      const text = model.getLineContent(line).split('%%', 1)[0]
      for (const match of text.matchAll(pattern)) {
        const id = match[0]
        if (line === position.lineNumber && match.index! + 1 === word.startColumn) continue
        if (!keywordSet.has(id)) declared.add(id)
        if (declared.size >= 500) break
      }
    }
    return { suggestions: [
      ...mermaidKeywords.map(label => ({ label, insertText: label, range, kind: monaco.languages.CompletionItemKind.Keyword, detail: 'Mermaid 关键字' })),
      ...[...declared].map(label => ({ label, insertText: label, range, kind: monaco.languages.CompletionItemKind.Variable, detail: '当前文档中的节点或变量' }))
    ] }
  }
})

import 'monaco-editor/editor/browser/coreCommands.js'
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard.js'
import 'monaco-editor/editor/contrib/contextmenu/browser/contextmenu.js'
// registerMermaid provides semantic providers; the slim Monaco entry needs their UI actions.
import 'monaco-editor/editor/contrib/message/browser/messageController.js'
import 'monaco-editor/editor/contrib/rename/browser/rename.js'
import 'monaco-editor/editor/contrib/gotoSymbol/browser/goToCommands.js'
import 'monaco-editor/editor/standalone/browser/referenceSearch/standaloneReferenceSearch.js'
import 'monaco-editor/editor/contrib/find/browser/findController.js'
import 'monaco-editor/editor/contrib/folding/browser/folding.js'
import 'monaco-editor/editor/contrib/hover/browser/hoverContribution.js'
import 'monaco-editor/editor/contrib/comment/browser/comment.js'
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching.js'
import 'monaco-editor/editor/contrib/multicursor/browser/multicursor.js'
import 'monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js'
import 'monaco-editor/editor/contrib/snippet/browser/snippetController2.js'
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js'
import 'monaco-editor/editor/contrib/tokenization/browser/tokenization.js'
import 'monaco-editor/editor/contrib/semanticTokens/browser/documentSemanticTokens.js'
import 'monaco-editor/editor/contrib/semanticTokens/browser/viewportSemanticTokens.js'

self.MonacoEnvironment = { getWorker: () => new EditorWorker() }

monaco.editor.defineTheme('diagram-paper', {
  base: 'vs', inherit: true,
  rules: [
    { token: 'keyword', foreground: '2457B8', fontStyle: 'bold' },
    { token: 'keyword.flowchart', foreground: '2457B8', fontStyle: 'bold' },
    { token: 'keyword.diagram', foreground: '7C3AED', fontStyle: 'bold' },
    { token: 'type', foreground: '8B3A8B', fontStyle: 'bold' },
    { token: 'type.identifier', foreground: '8B3A8B' },
    { token: 'variable', foreground: '9A5B13' },
    { token: 'identifier', foreground: '9A5B13' },
    { token: 'number', foreground: 'B54708' },
    { token: 'string', foreground: '087F73' },
    { token: 'string.escape', foreground: 'C2410C' },
    { token: 'comment', foreground: '55726A', fontStyle: 'italic' },
    { token: 'annotation', foreground: 'A23E48' },
    { token: 'operator', foreground: 'A23E48' },
    { token: 'delimiter', foreground: '68747E' },
    { token: 'delimiter.bracket', foreground: '6D28D9' }
  ],
  colors: {
    'editor.background': '#FFFFFF', 'editor.foreground': '#202731',
    'editorLineNumber.foreground': '#718096', 'editorLineNumber.activeForeground': '#2056B6',
    'editor.lineHighlightBackground': '#F5F8FD', 'editorCursor.foreground': '#2056B6',
    'editor.selectionBackground': '#CDE1FF', 'editor.inactiveSelectionBackground': '#DFECFF',
    'editorIndentGuide.background1': '#E8EDF0', 'editorIndentGuide.activeBackground1': '#B7C8CF',
    'editorBracketMatch.background': '#EDE9FE', 'editorBracketMatch.border': '#8B5CF6'
  }
})

export { monaco }
export const enableMermaid = () => registerMermaid(monaco)
