# Security

Please report vulnerabilities through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability**. Do not open a public issue.

The latest version is supported.

In scope: anything a crafted input file can do beyond producing findings, such as running code,
polluting prototypes, making a network request, writing outside the named file, hanging the process
within the documented size limits, or injecting markup into the playground.

Tool definitions can contain internal names and URLs. The command line and the playground make no
network requests, but reports quote the input, so treat them like the input.
