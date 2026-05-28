const React = require("react");
const { cloneElement } = React;

const button = React.createElement("button", { className: "test" }, "Click me");
const cloned = cloneElement(button, { "aria-describedby": "test-id" });

console.log("Original props:", button.props);
console.log("Cloned props:", cloned.props);
