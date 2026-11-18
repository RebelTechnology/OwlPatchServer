"""Zips the contents of a directory: zipdir.py OUT.zip DIR [SUBDIR ...].

Every file under each SUBDIR of DIR (all of DIR when none is given) is stored with its path
relative to DIR, so a Heavy export has c/HvHeavy.cpp, unity/..., and so on. Entries are written in
sorted order with a fixed time stamp, so the same export gives the same zip. Run with python3 by
the compiler service (the toolchain image has no `zip` command). Symbolic links are skipped.
"""
import os
import sys
import zipfile


def main(argv):
    if len(argv) < 3:
        sys.stderr.write("usage: zipdir.py OUT.zip DIR [SUBDIR ...]\n")
        return 2
    out, root = argv[1], os.path.abspath(argv[2])
    subs = argv[3:] or ["."]
    files = []
    for sub in subs:
        base = os.path.join(root, sub)
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames.sort()
            for name in sorted(filenames):
                path = os.path.join(dirpath, name)
                if os.path.islink(path) or not os.path.isfile(path):
                    continue
                files.append(os.path.relpath(path, root))
    files = sorted(set(files))
    if not files:
        sys.stderr.write("nothing to zip\n")
        return 1
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for rel in files:
            info = zipfile.ZipInfo(rel, (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            with open(os.path.join(root, rel), "rb") as f:
                z.writestr(info, f.read())
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
