#!/bin/bash

echoEnd() {
    echo "$(date '+%Y-%m-%d %H:%M:%S'): $* [END]"
    echo "$endLine"
}

install_nvm() {
    if command -v nvm &> /dev/null; then
        echo "NVM already installed."
        nvm --version
        return 0
    fi

    echo "Installing NVM..."
    curl -o- https://raw.githubusercontent.com/creationix/nvm/master/install.sh | bash
    check_exit_status

    export NVM_DIR="$HOME/.nvm"
    [ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
    
    echo "export NVM_DIR=\"\$HOME/.nvm\"" >> "$WORKSPACE/.nvm_env"
    echo "\[ -s \"\$NVM_DIR/nvm.sh\" \] && \\. \"\$NVM_DIR/nvm.sh\"" >> "$WORKSPACE/.nvm_env"
    
    command -v nvm &> /dev/null && echo "NVM installed." && nvm --version || { echo "NVM failed."; exit 1; }
}

configureNodeJs() {
    echoStart "Configure Node.js using NVM"
    install_nvm
    nvm install 22.13.1
    nvm use 22.13.1
    node --version
    npm --version
    nvm ls
    echoEnd "Configure Node.js using NVM"
}

configureNodeJs