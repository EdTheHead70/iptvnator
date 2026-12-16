// Keep Zone's fakeAsync helpers while preserving the Angular 21 test scheduler.
import 'zone.js';
import 'zone.js/testing';
import { setupZonelessTestEnv } from 'jest-preset-angular/setup-env/zoneless/index.mjs';
import { installDuplicateVideoJsQualityLevelsWarnFilter } from '@iptvnator/shared/testing';

Object.defineProperty(globalThis, 'jest', {
    configurable: true,
    value: import.meta.jest,
});

if (
    typeof (globalThis as { IDBFactory?: unknown }).IDBFactory === 'undefined'
) {
    Object.defineProperty(globalThis, 'IDBFactory', {
        configurable: true,
        value: class MockIDBFactory {},
    });
}

if (!Element.prototype.animate) {
    Element.prototype.animate = () =>
        ({
            cancel: () => undefined,
            finished: Promise.resolve(),
        }) as unknown as Animation;
}

// jsdom has no element scrolling, and the CDK viewport scrolls its host: a
// test that reveals a row would throw instead of moving a scroll offset.
if (!Element.prototype.scrollTo) {
    Element.prototype.scrollTo = () => undefined;
}

// jsdom does not provide structuredClone, while the renderer does.
globalThis.structuredClone ??= <T>(value: T): T =>
    JSON.parse(JSON.stringify(value)) as T;

installDuplicateVideoJsQualityLevelsWarnFilter();

setupZonelessTestEnv({
    errorOnUnknownElements: true,
    errorOnUnknownProperties: true,
});
