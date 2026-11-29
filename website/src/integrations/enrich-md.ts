import type { AstroIntegration } from 'astro'
import { readFileSync, writeFileSync } from 'fs'
import { join, relative } from 'path'
import { fileURLToPath } from 'url'
import { globSync } from 'glob'
import TurndownService from 'turndown'

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
})
// Cast: turndown's types restrict tag names to `keyof HTMLElementTagNameMap`,
// but we also want to strip 'svg', a valid SVG element.
turndown.remove([
  'svg' as any,
  'video',
  'picture',
  'script',
  'style',
  'noscript',
  'iframe',
  'button',
])

// Page chrome inside <main> (docs sidebar, table of contents, breadcrumb,
// previous/next links) is a `nav`, alone or in an `aside`. An `aside` without
// a `nav` is content (key takeaways, call to action) and stays.
turndown.remove(
  (node) =>
    node.nodeName === 'NAV' ||
    (node.nodeName === 'ASIDE' && !!node.querySelector('nav'))
)

// Fence long enough to wrap code that itself contains backtick fences.
function fence(code: string, lang: string): string {
  const longest = Math.max(
    2,
    ...(code.match(/`{3,}/g) ?? []).map((run) => run.length)
  )
  const marks = '`'.repeat(longest + 1)
  return `\n\n${marks}${lang}\n${code}\n${marks}\n\n`
}

// Expressive Code renders one `<div class="ec-line">` per line, which Turndown
// would flatten into a single paragraph. Rebuild the fenced block, with the
// frame's file name as a lead line.
turndown.addRule('expressiveCode', {
  filter: (node) =>
    node.nodeName === 'DIV' && node.classList.contains('expressive-code'),
  replacement: (_content, node) => {
    const element = node as HTMLElement
    const pre = element.querySelector('pre')
    if (!pre) return ''
    const lines = Array.from(pre.querySelectorAll('.ec-line')).map((line) =>
      (line.querySelector('.code') ?? line).textContent!.replace(/\n$/, '')
    )
    const lang = pre.getAttribute('data-language') ?? ''
    const title = element.querySelector('figcaption .title')?.textContent
    const code = fence(lines.join('\n'), lang === 'plaintext' ? '' : lang)
    return title ? `\n\n\`${title}\`${code}` : code
  },
})

// Mermaid diagrams stay as source, rendered in the browser by the site.
turndown.addRule('mermaid', {
  filter: (node) =>
    node.nodeName === 'PRE' && node.classList.contains('mermaid'),
  replacement: (_content, node) =>
    fence(node.textContent!.replace(/\n$/, ''), 'mermaid'),
})

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

/**
 * Astro integration that generates a `.md` twin for every rendered HTML
 * page. Title and description come from <head>, body from <main>.
 *
 * Why: LLM crawlers and "view as markdown" clients can fetch the `.md`
 * URL directly. A `_headers` file is also written with a
 * RFC 8288 Link header pointing each HTML page to its markdown alternate.
 */
export default function enrichMd(): AstroIntegration {
  let siteUrl = ''
  return {
    name: 'enrich-md',
    hooks: {
      'astro:config:done': ({ config }) => {
        siteUrl = config.site?.replace(/\/$/, '') || ''
      },
      'astro:build:done': ({ dir }) => {
        const distDir = fileURLToPath(dir)
        const htmlFiles = globSync('**/*.html', { cwd: distDir })

        let generated = 0
        const mdPages: Array<{ urlPath: string; mdUrlPath: string }> = []

        for (const htmlFile of htmlFiles) {
          const htmlPath = join(distDir, htmlFile)
          const html = readFileSync(htmlPath, 'utf-8')

          // Skip redirect pages (they have no <main>).
          const mainMatch = html.match(/<main[^>]*>([\s\S]*?)<\/main>/)
          if (!mainMatch) continue

          // The 404 pages are no content.
          if (/(^|\/)404\.html$/.test(htmlFile)) continue

          const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/)
          const descMatch = html.match(
            /<meta\s+name="description"\s+content="([^"]*)"/
          )
          const title = titleMatch?.[1]?.trim()
          if (!title) continue
          const description = descMatch?.[1]
            ? decodeHtmlEntities(descMatch[1])
            : undefined

          const body = turndown.turndown(mainMatch[1]).trim()
          if (!body) continue

          const slug = relative(distDir, htmlPath)
            .replace(/\.html$/, '')
            .replace(/(^|\/)index$/, '')
          const url = slug ? `${siteUrl}/${slug}` : `${siteUrl}/`

          const fm = [
            '---',
            `title: ${JSON.stringify(decodeHtmlEntities(title))}`,
            ...(description
              ? [`description: ${JSON.stringify(description)}`]
              : []),
            `url: ${JSON.stringify(url)}`,
            '---',
          ].join('\n')

          const mdPath = htmlPath.replace(/\.html$/, '.md')
          writeFileSync(mdPath, `${fm}\n\n${body}\n`)
          generated++

          const urlPath = slug ? `/${slug}` : '/'
          const mdUrlPath = slug ? `/${slug}.md` : '/index.md'
          mdPages.push({ urlPath, mdUrlPath })
        }

        // _headers: advertise the .md alternate for each HTML page, serve .md
        // files with the correct content type and cache hashed assets for good.
        // Cloudflare reads at most 100 rules, so the pages of a folder share one
        // splat rule (every page there has its .md, only redirect stubs don't
        // and they never render).
        const alternate = (path: string) =>
          `  Link: <${path}>; rel="alternate"; type="text/markdown"`
        const sections: string[] = []
        const folders = new Set<string>()
        for (const { urlPath, mdUrlPath } of mdPages) {
          const folder = urlPath.match(/^\/([^/]+)\/./)?.[1]
          if (folder) folders.add(folder)
          else sections.push(`${urlPath}\n${alternate(mdUrlPath)}`)
        }
        for (const folder of [...folders].sort()) {
          sections.push(`/${folder}/*\n${alternate(`/${folder}/:splat.md`)}`)
        }
        sections.push(
          '/_astro/*\n  Cache-Control: public, max-age=31536000, immutable'
        )
        // Last, so it also strips the Link a folder rule gives its .md files.
        // Each twin names its HTML page as canonical, so Google indexes the
        // page rather than its duplicate.
        const canonical = (path: string) =>
          `  Link: <${siteUrl}${path}>; rel="canonical"`
        sections.push(
          `/*.md\n  ! Link\n${canonical('/:splat')}\n  Content-Type: text/markdown; charset=utf-8`
        )
        // The home page twin is /index.md, whose splat is not its path.
        sections.push(`/index.md\n  ! Link\n${canonical('/')}`)
        writeFileSync(join(distDir, '_headers'), sections.join('\n\n') + '\n')

        console.log(
          `Generated ${generated} .md files and _headers with ${sections.length} rules`
        )

        const included = writeLlmsFull(distDir, siteUrl)
        if (included) {
          console.log(
            `Generated llms-full.txt with ${included} documentation pages`
          )
        }
      },
    },
  }
}

/**
 * Writes /llms-full.txt: every documentation page in one markdown file, in the
 * order /llms.txt lists them, so an LLM can take in the whole documentation
 * with a single request. Built from the `.md` twins, with their frontmatter
 * turned into a heading and a source line.
 */
function writeLlmsFull(distDir: string, siteUrl: string): number {
  let index: string
  try {
    index = readFileSync(join(distDir, 'llms.txt'), 'utf-8')
  } catch {
    return 0
  }

  const header = index.split('\n## ')[0].trim()
  const docsSection = index.split('\n## Documentation\n')[1]?.split('\n## ')[0]
  if (!docsSection) return 0

  const parts: string[] = []
  for (const match of docsSection.matchAll(/^- \[[^\]]*\]\(([^)]+)\)/gm)) {
    const path = match[1].replace(siteUrl, '').replace(/\/$/, '')
    let md: string
    try {
      md = readFileSync(join(distDir, `${path}.md`), 'utf-8')
    } catch {
      continue
    }
    const frontmatter = md.match(/^---\n([\s\S]*?)\n---\n/)
    const title = frontmatter?.[1].match(/^title: (.*)$/m)?.[1]
    const body = frontmatter ? md.slice(frontmatter[0].length).trim() : md
    const heading = title ? JSON.parse(title) : path
    parts.push(`# ${heading}\n\nSource: ${match[1]}\n\n${body}`)
  }

  writeFileSync(
    join(distDir, 'llms-full.txt'),
    `${header}\n\n${parts.join('\n\n---\n\n')}\n`
  )
  return parts.length
}
