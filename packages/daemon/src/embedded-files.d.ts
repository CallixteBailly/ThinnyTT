// A file embedded in the binary of the daemon (Bun: an import with `{ type: "file" }`).
declare module "*.py" {
  const path: string;
  export default path;
}
