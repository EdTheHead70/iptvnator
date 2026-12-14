import {
    normalizeServerBaseUrl,
    normalizeServerConnection,
} from './server-connection';

describe('server connection settings', () => {
    it('normalizes valid HTTP origins', () => {
        expect(normalizeServerBaseUrl(' https://server.example.test/ ')).toBe(
            'https://server.example.test'
        );
    });

    it('rejects credentials and non-http protocols', () => {
        expect(normalizeServerBaseUrl('file:///tmp/server')).toBe('');
        expect(normalizeServerBaseUrl('https://user:pass@server.test')).toBe('');
    });

    it('cannot enable a connection without a valid URL', () => {
        expect(normalizeServerConnection({ enabled: true, baseUrl: 'bad' })).toEqual({
            enabled: false,
            baseUrl: '',
        });
    });
});
