export class CheckError extends Error {
    exitCode;
    code;
    constructor(message, exitCode, code) {
        super(message);
        this.name = "CheckError";
        this.exitCode = exitCode;
        this.code = code;
    }
}
export function errorMessage(err) {
    if (err instanceof Error)
        return err.message;
    return String(err);
}
