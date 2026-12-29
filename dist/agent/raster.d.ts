export type Raster = Readonly<{
    width: number;
    height: number;
    orientation: number | null;
    type: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
}>;
export declare function rasterInfo(b: Buffer): Raster | undefined;
