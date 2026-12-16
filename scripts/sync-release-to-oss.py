"""把 dist/ 下的发布资产按平台目录镜像到 OSS（wenlanstudio-downloads，青岛）。

用法：python scripts/sync-release-to-oss.py [distDir]   （GitHub Release 资产下载到本机后手动调用）

映射规则（与 src/main/updateFeeds.ts 的候选链同口径）：
  wenlan-win-*    → win/     （latest.yml 合并了 x64/arm64 两条目，同目录自选）
  wenlan-mac-*    → mac/
  wenlan-linux-*  → linux/
  latest.yml      → win/     electron-updater on Windows
  latest-mac.yml  → mac/     electron-updater on macOS
  latest-linux.yml→ linux/   electron-updater on Linux
  SHA256SUMS.txt  → 根
  其余（builder-debug.yml 等）跳过。

凭证走环境变量 OSS_AK_ID / OSS_AK_SECRET（本机从 ~/.aliyun/config.json
的 wenlan-oss profile 注入；RAM 用户 wenlan-release-bot，仅 wenlanstudio-downloads 桶读写权限）。

大文件走分片断点续传（oss2.resumable_upload），每件失败重试 3 次；
外层 workflow 还套了 timeout 命令，防止上传连接停滞时无限挂住。

固定别名：每个安装包上传后再服务端复制一份去掉版本号的文件名
（win/wenlan-win-x64-setup.exe、mac/wenlan-mac-x64.dmg 等），官网下载
链接指向别名，发版无需改官网。latest*.yml 仍指向带版本号原文件，
electron-updater 链路完全不受影响。
"""
import os
import re
import sys
import tempfile
import time

try:
    import oss2
except ImportError:
    print('ERROR: oss2 not installed (pip install oss2)')
    sys.exit(1)

DIST = sys.argv[1] if len(sys.argv) > 1 else 'dist'
BUCKET = 'wenlanstudio-downloads'
ENDPOINT = 'https://oss-cn-qingdao.aliyuncs.com'
TIMEOUT = int(os.environ.get('OSS_TIMEOUT_SECONDS', '180'))
RETRIES = int(os.environ.get('OSS_RETRIES', '3'))
RESUMABLE_THRESHOLD = 8 * 1024 * 1024
PART_SIZE = 8 * 1024 * 1024


def log(message):
    print(message, flush=True)


def target_key(name):
    if name.startswith('wenlan-win-'):
        return f'win/{name}'
    if name.startswith('wenlan-mac-'):
        return f'mac/{name}'
    if name.startswith('wenlan-linux-'):
        return f'linux/{name}'
    if name == 'latest.yml':
        return f'win/{name}'
    if name == 'latest-mac.yml':
        return f'mac/{name}'
    if name == 'latest-linux.yml':
        return f'linux/{name}'
    if name == 'SHA256SUMS.txt':
        return name
    return None


# 安装包文件名 → 去版本号的固定别名。只匹配 win/mac 的 x64/arm64 安装包；
# latest*.yml / SHA256SUMS / blockmap 不匹配，跳过。用后缀解析而非版本正则，
# 兼容 1.8.0-beta.1 这类带预发布段、甚至未来含连字符的版本号。
HEAD_RE = re.compile(r'^wenlan-(?:win|mac)-(?:x64|arm64)-')


def alias_key(key):
    """win/wenlan-win-x64-1.7.0-setup.exe → win/wenlan-win-x64-setup.exe。"""
    folder, _, name = key.rpartition('/')
    head = HEAD_RE.match(name)
    if not head:
        return None
    for ext in ('.exe', '.dmg', '.zip'):
        if name.endswith(ext):
            stem = name[: -len(ext)]
            setup = '-setup' if stem.endswith('-setup') else ''
            alias_name = head.group(0)[:-1] + setup + ext
            return f'{folder}/{alias_name}' if folder else alias_name
    return None


def copy_alias(bucket, source_key, target_key):
    """OSS 服务端复制（无上行流量），失败重试 RETRIES 次。"""
    for attempt in range(1, RETRIES + 1):
        try:
            bucket.copy_object(BUCKET, source_key, target_key)
            log(f'alias {target_key} <- {source_key}')
            return
        except Exception as exc:  # noqa: BLE001 — 逐次重试，最后统一失败
            log(f'FAILED alias attempt {attempt}/{RETRIES} {target_key}: {exc}')
            if attempt == RETRIES:
                raise
            time.sleep(2 ** attempt)


def remote_size(bucket, key):
    try:
        return int(bucket.get_object_meta(key).content_length)
    except oss2.exceptions.NoSuchKey:
        return None
    except Exception as exc:  # noqa: BLE001 — 探测失败只降级为「重新上传」
        log(f'WARN meta {key}: {exc}')
        return None


def upload_one(bucket, key, local, store):
    size = os.path.getsize(local)
    if size >= RESUMABLE_THRESHOLD and remote_size(bucket, key) == size:
        log(f'skip {key} (same size already on OSS: {size} bytes)')
        return

    for attempt in range(1, RETRIES + 1):
        try:
            if size >= RESUMABLE_THRESHOLD:
                oss2.resumable_upload(
                    bucket, key, local,
                    store=store,
                    multipart_threshold=RESUMABLE_THRESHOLD,
                    part_size=PART_SIZE,
                    num_threads=4,
                )
            else:
                bucket.put_object_from_file(key, local)
            log(f'uploaded {key} ({size} bytes)')
            return
        except Exception as exc:  # noqa: BLE001 — 逐件重试，最后统一失败退出
            log(f'FAILED attempt {attempt}/{RETRIES} {key}: {exc}')
            if attempt == RETRIES:
                raise
            time.sleep(2 ** attempt)


def main():
    ak_id = os.environ.get('OSS_AK_ID')
    ak_secret = os.environ.get('OSS_AK_SECRET')
    if not ak_id or not ak_secret:
        print('OSS_AK_ID / OSS_AK_SECRET not set — nothing to do')
        return

    if not os.path.isdir(DIST):
        print(f'ERROR: dist dir not found: {DIST}')
        sys.exit(1)

    auth = oss2.Auth(ak_id, ak_secret)
    bucket = oss2.Bucket(auth, ENDPOINT, BUCKET, connect_timeout=TIMEOUT)
    store = oss2.ResumableStore(
        root=os.path.join(tempfile.gettempdir(), 'wenlan-oss-upload')
    )

    failed = []
    for name in sorted(os.listdir(DIST)):
        local = os.path.join(DIST, name)
        if not os.path.isfile(local):
            continue
        key = target_key(name)
        if key is None:
            print(f'skip {name}', flush=True)
            continue
        try:
            upload_one(bucket, key, local, store)
            alias = alias_key(key)
            if alias:
                copy_alias(bucket, key, alias)
        except Exception:  # noqa: BLE001 — 记录后继续传下一件
            failed.append(key)

    if failed:
        print(f'OSS sync FAILED for {len(failed)} file(s): {failed}', flush=True)
        sys.exit(1)
    print('OSS sync done', flush=True)


if __name__ == '__main__':
    main()
