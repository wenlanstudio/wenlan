# Debugging

> 说明：本文出现的 `src/`、`test/`、`scripts/`、`out/`、`dist/` 等路径，均以桌面应用包 `packages/desktop/` 为基准（仓库根目录访问时需加此前缀）。源码实际位于 `packages/desktop/src/`。

## Use Visual Studio Code

The simplest way is to use the launch configurations in `.vscode/launch.json`:

- `Debug Main Process` — launches electron-vite and attaches to the main process.
- `Debug Renderer Process` — attaches to the renderer via Chrome DevTools Protocol (port `9222`).
- `Debug All` — a compound that runs both of the above.

You can set breakpoints and use the `debugger` statement.

**Prerequisites:**

- VS Code's built-in JavaScript debugger (no extension needed — available since VS Code 1.47)

## Use Chrome Developer Tools

You can use the built-in developer tools via `View -> Toggle Developer Tools` in debug mode. For the main process, `pnpm run perf:inspect` exposes a Node inspector on port `5858` against the previewed build (see [PERFORMANCE.md](PERFORMANCE.md)).

### Debug built application

You can use the default Electron command-line parameters to enable debug mode as described above. The built binary lives in `dist/`.

```shell
$ wenlan --inspect=5858 --remote-debugging-port=8315
```

## Debug slow startup performance

Regardless of whether you are using the built or development version, you can use the [node-profiler](https://github.com/fxha/node-profiler) to analysis startup issues. Please follow the tool description for setup. Afterwards, launch the following commands in parallel (e.g. use three terminal windows and launch Wenlan last).

```shell
$ node-profiler main
$ node-profiler renderer
$ wenlan --inspect=5858 --remote-debugging-port=8315
```

After the successful launch of Wenlan, press `Ctrl+C` on both `node-profiler` instances. The tools created two files named `main.cpuprofile` and `renderer.cpuprofile`. You can now analyse these files via _Chrome Developer Tools_ or _Visual Studio Code_.
