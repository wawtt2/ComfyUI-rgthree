export function getComfyBasePath() {
    const pathname = window.location.pathname;
    const marker = "/rgthree/";
    const markerIndex = pathname.indexOf(marker);
    if (markerIndex >= 0) {
        const before = pathname.slice(0, markerIndex);
        return before.endsWith("/api") ? before.slice(0, -4) : before;
    }
    return pathname.replace(/\/[^/]*$/, "");
}
export function getRgthreeServerBase() {
    return `${getComfyBasePath()}/api/rgthree`;
}
export function getRgthreeApiBase() {
    return `${getRgthreeServerBase()}/api`;
}
