import { spawn } from 'node:child_process'

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun'

export const PACKAGE_MANAGERS: PackageManager[] = ['npm', 'pnpm', 'yarn', 'bun']

/** The package manager that ran `create micdrop`, npm when none is known */
export function detectPackageManager(
  userAgent = process.env.npm_config_user_agent
): PackageManager {
  const name = userAgent?.split('/')[0]
  return PACKAGE_MANAGERS.includes(name as PackageManager)
    ? (name as PackageManager)
    : 'npm'
}

/** How a script of package.json is run */
export function runCommand(pm: PackageManager, script: string): string {
  return pm === 'npm' ? `npm run ${script}` : `${pm} ${script}`
}

/** Installs the dependencies of a project, with the output on the terminal */
export function install(pm: PackageManager, cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(pm, ['install'], {
      cwd,
      stdio: 'inherit',
      // npm and pnpm are .cmd scripts on Windows
      shell: process.platform === 'win32',
    })
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`${pm} install exited with code ${code}`))
    )
  })
}
