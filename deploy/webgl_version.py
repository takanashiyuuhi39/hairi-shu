"""Read CN public Unity metadata only. Never load credentials or execute game code."""
import json
import re
import urllib.request
import warnings
from concurrent.futures import ThreadPoolExecutor

import UnityPy

ORIGIN = "https://game.maj-soul.com"
VERSION_FILE = "myassets/docs_version/version.json"


def fetch(path, limit):
    with urllib.request.urlopen(ORIGIN + path, timeout=7) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError("metadata size limit exceeded")
    return data


def bundle(name):
    if not re.fullmatch(r"[\w-]{1,150}\.majset", name, re.ASCII):
        raise ValueError("invalid bundle name")
    data = fetch("/assetbundles/ASTC/" + name, 8 << 20)
    if not data.startswith(b"UnityFS\0"):
        raise ValueError("invalid Unity metadata")
    UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.0f1"
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        return UnityPy.load(data)


def resource():
    manifest = bundle("bundle_info_so.majset")
    for obj in manifest.objects:
        if obj.type.name != "MonoBehaviour":
            continue
        table = obj.read_typetree()
        for item in table.get("assetInfos", []):
            if item["assetPath"].replace("\\", "/").lower() != VERSION_FILE:
                continue
            index = item["ownerBundleIndex"]
            if not 0 <= index < len(table["bundleInfos"]):
                raise ValueError("invalid metadata index")
            source = bundle(table["bundleInfos"][index]["name"])
            for path, pointer in source.container.items():
                if path.replace("\\", "/").lower() == VERSION_FILE:
                    data = json.loads(pointer.read().m_Script)
                    if data["platform"] == "WebGL" and re.fullmatch(r"\d+(?:\.\d+){2,3}", data["version"]):
                        return data["version"]
    raise ValueError("WebGL resource version missing")


def main():
    with ThreadPoolExecutor(max_workers=2) as pool:
        version = pool.submit(resource)
        page = fetch("/1/", 2 << 20).decode("utf-8")
        product = re.search(r'productVersion\s*:\s*"(\d+(?:\.\d+){2,3})"', page)
        if not product:
            raise ValueError("Unity productVersion missing")
        print(json.dumps({"package": product[1], "resource": version.result()}))


if __name__ == "__main__":
    main()
