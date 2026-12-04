import { describe, expect, it } from 'vitest';
import type { SOPAsset } from '#lib/sdk/types.js';
import { assetKind, assetUrl, findAsset, imagesInLine, usedAssetIds } from './sopAssets';

const asset = (id: string, file_name: string): SOPAsset => ({ id, file_name, content_hash: '', created_at: '' });
const assets = [asset('a1', 'Gel Image.png'), asset('a2', 'stain.jpg')];

describe('findAsset', () => {
    it('matches assets/ hrefs by decoded file name, ignoring case', () => {
        expect(findAsset('assets/Gel%20Image.png', assets)?.id).toBe('a1');
        expect(findAsset('assets/STAIN.JPG', assets)?.id).toBe('a2');
    });

    it('ignores other hrefs, unknown names and broken escapes', () => {
        expect(findAsset('https://example.com/stain.jpg', assets)).toBeUndefined();
        expect(findAsset('assets/missing.png', assets)).toBeUndefined();
        expect(findAsset('assets/%E0%A4%A.png', assets)).toBeUndefined();
        expect(findAsset('assets/stain.jpg', null)).toBeUndefined();
    });
});

describe('imagesInLine', () => {
    it('finds every uploaded image in a line, with its alt text', () => {
        const line = '| ![Before](assets/Gel%20Image.png) | ![](<assets/stain.jpg> "After") |';
        expect(imagesInLine(line, assets)).toEqual([
            { asset: assets[0], alt: 'Before' },
            { asset: assets[1], alt: 'stain.jpg' }
        ]);
    });

    it('leaves out external images, unknown assets and plain links', () => {
        const line = '![x](https://example.com/a.png) ![y](assets/missing.png) [z](assets/stain.jpg)';
        expect(imagesInLine(line, assets)).toEqual([]);
    });
});

describe('assetUrl', () => {
    it('points at the download route', () => {
        expect(assetUrl(asset('id 1', 'x.png'))).toBe('/api/assets/download?id=id%201');
    });
});

describe('assetKind', () => {
    it('tells images, PDFs and other files apart by extension', () => {
        expect(assetKind('Gel Image.PNG')).toBe('image');
        expect(assetKind('photo.jpeg')).toBe('image');
        expect(assetKind('diagram.svg')).toBe('image');
        expect(assetKind('sds.pdf')).toBe('pdf');
        expect(assetKind('SDS.PDF')).toBe('pdf');
        expect(assetKind('notes.docx')).toBe('other');
        expect(assetKind('README')).toBe('other');
    });
});

describe('usedAssetIds', () => {
    it('finds the uploaded files that links, images and references point at', () => {
        const text = [
            '![Before](assets/Gel%20Image.png)',
            'See [the SDS](<assets/sds sheet.pdf> "SDS").',
            '[ref]: assets/STAIN.JPG'
        ].join('\n');
        const all = [...assets, asset('a3', 'sds sheet.pdf'), asset('a4', 'unused.png')];
        expect([...usedAssetIds(text, all)].sort()).toEqual(['a1', 'a2', 'a3']);
    });

    it('ignores unknown names and plain text that mentions a file', () => {
        expect(usedAssetIds('stain.jpg and ![x](assets/missing.png)', assets).size).toBe(0);
    });
});
