import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { EditorContent, useEditor, type Editor as Tiptap } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { Markdown } from '@tiptap/markdown'
import type { EntityType } from '../shared/types'
import { api, attempt, Icon, message, Modal, openEntity, toast, useData } from './base'

export interface EditorHandle {
  focus: () => void
  clear: () => void
  content: () => { doc: unknown; text: string; inline: { type: EntityType; ref: string }[] }
}

const SCHEME = 'ck-item:'
const TYPES: EntityType[] = ['nota', 'tarefa', 'projeto', 'arquivo']

function references(doc: unknown) {
  const found = new Map<string, { type: EntityType; ref: string }>()
  for (const match of JSON.stringify(doc).matchAll(/ck-item:(\w+)\/([\w-]+)/g)) if (TYPES.includes(match[1] as EntityType)) found.set(match[0], { type: match[1] as EntityType, ref: match[2] })
  return [...found.values()]
}

async function addImage(editor: Tiptap, file: File) {
  const image = await attempt(async () => api.addImage(new Uint8Array(await file.arrayBuffer()), file.type, file.name || 'Imagem colada'))
  if (image) editor.chain().focus().setImage({ src: `/_anexo/${image.id}`, alt: image.name }).run()
}

export function EntityPicker({ title, projectId, onPick, onClose, withRelation }: {
  title: string; projectId: string | null; onPick: (item: { type: EntityType; ref: string; title: string }, relation: string) => void; onClose: () => void; withRelation?: boolean
}) {
  const [text, setText] = useState('')
  const [relation, setRelation] = useState('relacionado a')
  const { data = [] } = useData(() => api.entities(text, projectId), [text, projectId])
  const pick = async (item: { type: EntityType; ref: string; title: string }) => {
    const ref = item.type === 'arquivo' && item.ref.startsWith('f:') ? await attempt(() => api.fileRefFromHandle(item.ref)) : item.ref
    if (ref) onPick({ ...item, ref }, relation)
  }
  const external = async (load: () => Promise<string | null>) => {
    const ref = await attempt(load)
    if (ref) onPick({ type: 'arquivo', ref, title: 'arquivo' }, relation)
  }
  return (
    <Modal title={title} onClose={onClose}>
      <div className="linha">
        <input autoFocus aria-label="Procurar item" placeholder="Procurar arquivo, nota, tarefa ou projeto" value={text} onChange={(event) => setText(event.target.value)} />
        {withRelation && (
          <select aria-label="Relação" value={relation} onChange={(event) => setRelation(event.target.value)}>
            {['relacionado a', 'registrada em', 'depende de', 'origina', 'substitui', 'contradiz'].map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
      </div>
      <ul className="lista curta">
        {data.map((item) => (
          <li key={`${item.type}:${item.ref}`}>
            <button className="item" onClick={() => void pick(item)}>
              <Icon name={{ arquivo: 'arquivo', nota: 'notas', tarefa: 'tarefas', projeto: 'projetos' }[item.type]} />
              <span>
                <strong>{item.title}</strong>
                <small>{item.sub}</small>
              </span>
            </button>
          </li>
        ))}
        {!data.length && <li className="nada">Nenhum item com esse nome.</li>}
      </ul>
      <footer className="linha fim">
        <button className="botao normal" onClick={() => void external(() => api.pickFolderRef(projectId))}>
          <Icon name="pasta" size={16} /> Escolher pasta
        </button>
        <button className="botao normal" onClick={() => void external(() => api.pickFileRef(projectId))}>
          <Icon name="arquivo" size={16} /> Escolher arquivo
        </button>
      </footer>
    </Modal>
  )
}

export function Editor({ doc, projectId, onChange, ref, placeholder, autoFocus, compact, label = 'Texto da nota' }: {
  doc: unknown; projectId: string | null; onChange: () => void; ref: Ref<EditorHandle>; placeholder: string; autoFocus?: boolean; compact?: boolean; label?: string
}) {
  const [source, setSource] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const change = useRef(onChange)
  change.current = onChange
  const owner = useRef(projectId)
  owner.current = projectId
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false, autolink: true, protocols: ['ck-item'], isAllowedUri: (url, context) => url.startsWith(SCHEME) || context.defaultValidate(url) } }),
      Image, Markdown
    ],
    content: (doc as object) ?? '',
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      attributes: { class: 'texto', 'aria-label': label, 'data-placeholder': placeholder, spellcheck: 'true', role: 'textbox', 'aria-multiline': 'true' },
      handlePaste: (_view, event) => {
        const images = [...(event.clipboardData?.files ?? [])].filter((item) => item.type.startsWith('image/'))
        if (images.length) {
          images.forEach((item) => void addImage(editor!, item))
          return true
        }
        const text = event.clipboardData?.getData('text/plain') ?? ''
        if (!event.clipboardData?.getData('text/html') && /^(#{1,6} |[-*] |\d+\. |```|> )/m.test(text)) {
          editor!.commands.insertContent(text, { contentType: 'markdown' })
          return true
        }
        return false
      },
      handleDrop: (_view, event) => {
        const files = [...((event as DragEvent).dataTransfer?.files ?? [])]
        if (!files.length) return false
        for (const item of files) {
          if (item.type.startsWith('image/')) void addImage(editor!, item)
          else
            void attempt(async () => {
              const id = await api.fileRef(owner.current, window.ck.pathOf(item))
              insertLink({ type: 'arquivo', ref: id, title: item.name })
            })
        }
        return true
      },
      handleClick: (_view, _position, event) => {
        const href = (event.target as HTMLElement).closest('a')?.getAttribute('href')
        if (!href) return false
        if (href.startsWith(SCHEME)) {
          const [type, id] = href.slice(SCHEME.length).split('/')
          openEntity(type, id)
        } else if (event.ctrlKey) void api.openExternal(href)
        else toast('Use Ctrl e clique para abrir o endereço')
        return true
      }
    },
    onUpdate: () => change.current()
  })

  const insertLink = useCallback((item: { type: EntityType; ref: string; title: string }) => {
    editor?.chain().focus().insertContent([{ type: 'text', text: item.title, marks: [{ type: 'link', attrs: { href: `${SCHEME}${item.type}/${item.ref}` } }] }, { type: 'text', text: ' ' }]).run()
  }, [editor])

  useImperativeHandle(ref, () => ({
    focus: () => void editor?.commands.focus('end'),
    clear: () => {
      setSource(null)
      editor?.commands.clearContent()
    },
    content: () => {
      if (source !== null) editor?.commands.setContent(source, { contentType: 'markdown', emitUpdate: false })
      const json = editor?.getJSON() ?? { type: 'doc', content: [] }
      return { doc: json, text: editor?.getText({ blockSeparator: '\n' }) ?? '', inline: references(json) }
    }
  }), [editor, source])

  useEffect(() => {
    if (!editor) return
    const refresh = () => setTick((n) => n + 1)
    editor.on('transaction', refresh)
    return () => void editor.off('transaction', refresh)
  }, [editor])
  const [, setTick] = useState(0)

  if (!editor) return null
  const tool = (name: string, label: string, active: boolean, run: () => void, content: React.ReactNode) => (
    <button key={name} type="button" className={active ? 'ativo' : ''} aria-pressed={active} aria-label={label} title={label} disabled={source !== null && name !== 'markdown'} onMouseDown={(event) => event.preventDefault()} onClick={run}>
      {content}
    </button>
  )
  const chain = () => editor.chain().focus()
  const toggleSource = () => {
    if (source === null) setSource(editor.getMarkdown())
    else {
      try {
        editor.commands.setContent(source, { contentType: 'markdown' })
        setSource(null)
      } catch (error) {
        toast(message(error), 'erro')
      }
    }
  }
  return (
    <div className={`editor ${compact ? 'compacto' : ''}`}>
      <div className="ferramentas" role="toolbar" aria-label="Formatação">
        {tool('h1', 'Título', editor.isActive('heading', { level: 1 }), () => chain().toggleHeading({ level: 1 }).run(), <b>T1</b>)}
        {tool('h2', 'Subtítulo', editor.isActive('heading', { level: 2 }), () => chain().toggleHeading({ level: 2 }).run(), <b>T2</b>)}
        {tool('b', 'Negrito', editor.isActive('bold'), () => chain().toggleBold().run(), <b>N</b>)}
        {tool('i', 'Itálico', editor.isActive('italic'), () => chain().toggleItalic().run(), <i>I</i>)}
        {tool('ul', 'Lista', editor.isActive('bulletList'), () => chain().toggleBulletList().run(), '•')}
        {tool('ol', 'Lista numerada', editor.isActive('orderedList'), () => chain().toggleOrderedList().run(), '1.')}
        {tool('code', 'Bloco de código', editor.isActive('codeBlock'), () => chain().toggleCodeBlock().run(), <Icon name="codigo" size={15} />)}
        {tool('img', 'Imagem', false, () => file.current?.click(), <Icon name="imagem" size={15} />)}
        {tool('ref', 'Inserir vínculo no texto', false, () => setPicking(true), <Icon name="vinculo" size={15} />)}
        {tool('markdown', source === null ? 'Editar como Markdown' : 'Voltar ao texto formatado', source !== null, toggleSource, 'MD')}
      </div>
      {source === null ? (
        <EditorContent editor={editor} className="folha" />
      ) : (
        <textarea className="texto fonte" aria-label="Markdown" value={source} onChange={(event) => (setSource(event.target.value), change.current())} />
      )}
      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(event) => {
        const item = event.target.files?.[0]
        if (item) void addImage(editor, item)
        event.target.value = ''
      }} />
      {picking && <EntityPicker title="Inserir vínculo no texto" projectId={projectId} onClose={() => setPicking(false)} onPick={(item) => (setPicking(false), setTimeout(() => insertLink(item)))} />}
    </div>
  )
}
