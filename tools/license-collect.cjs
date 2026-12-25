const fs = require('node:fs/promises')
const path = require('node:path')

const nodeModulesPath = path.resolve(__dirname, '..', 'node_modules')
const outputPath = path.resolve(__dirname, '..', 'components', 'src', 'util', 'licenseDetails.json')

const excludeFolders = [
    '.DS_Store',
    '.package-lock.json',
    '.bin',
    'esm',
    'commonjs',
    'dist',
    'build',
    'lib',
    'data',
    'tmpl'
]

const excludePatterns = [
    /take-counter.*/
]

function folderMatchesExcludePattern(dirPath) {
    const basename = path.basename(dirPath)

    for (const pattern of excludePatterns) {
        if (pattern.test(basename)) {
            return true
        }
    }
    return false
}

async function readJson(jsonPath) {
    const jsonString = await fs.readFile(jsonPath, { encoding: 'utf-8' })
    return JSON.parse(jsonString)
}

async function lastNodeModulesUpdateOnDisk() {
    const nodeModuleFolderStats = await fs.stat(nodeModulesPath)
    const packageLockStats = await fs.stat(path.resolve(nodeModulesPath, '.package-lock.json'))
    return {
        nodeModules: nodeModuleFolderStats.mtime.toISOString(),
        packageLock: packageLockStats.mtime.toISOString()
    }
}

async function lastLicenseCollectionNodeModulesUpdateTime() {
    try {
        const licenseDetails = await readJson(outputPath)
        return licenseDetails['lastUpdate']
    } catch {
        return false
    }
}

async function needsNewLicenseCollection() {
    const lastCollectionTime = await lastLicenseCollectionNodeModulesUpdateTime()
    if (!lastCollectionTime) {
        return true
    }

    const lastUpdateTime = await lastNodeModulesUpdateOnDisk()
    return lastCollectionTime.nodeModules !== lastUpdateTime.nodeModules
        || lastCollectionTime.packageLock !== lastUpdateTime.packageLock
}

async function getFolderPackageJson(dirPath) {
    try {
        const packageJsonPath = path.resolve(dirPath, 'package.json')
        return await readJson(packageJsonPath)
    } catch {
        return false
    }
}

const licensePatterns = [
    /.*license.*/,
    /.*LICENSE.*/
]

async function getFolderLicenseFile(dirPath) {
    const children = await fs.readdir(dirPath)
    for (const child of children) {
        const childPath = path.resolve(dirPath, child)

        try {
            const stats = await fs.stat(childPath)
            if (stats.isDirectory()) {
                continue
            }

            for (const pattern of licensePatterns) {
                if (pattern.test(child)) {
                    return {
                        file: childPath,
                        text: await fs.readFile(childPath, { encoding: 'utf-8' })
                    }
                }
            }
        } catch {
            continue
        }
    }

    return false
}

async function findModuleDetails(modulesFound, itemPath) {
    let stats;
    try {
        stats = await fs.stat(itemPath)
    } catch {
        return modulesFound
    }

    if (!stats.isDirectory()) {
        return modulesFound
    }

    if (excludeFolders.includes(path.basename(itemPath))) {
        return modulesFound
    }
    
    if (folderMatchesExcludePattern(itemPath)) {
        return modulesFound
    }

    const children = await fs.readdir(itemPath)
    for (const child of children) {
        const childPath = path.resolve(itemPath, child)
        modulesFound = await findModuleDetails(modulesFound, childPath)
    }

    const packageJson = await getFolderPackageJson(itemPath)
    if (!packageJson) {
        return modulesFound
    }

    let moduleFound = {
        name: path.basename(itemPath),
        path: itemPath,
        package: packageJson,
        license: {}
    }

    const licenseFileDetails = await getFolderLicenseFile(itemPath)
    if (licenseFileDetails) {
        moduleFound['license'] = licenseFileDetails
    }

    return modulesFound.concat([moduleFound]) 
}

async function getNodeModuleDetails() {
    return await findModuleDetails([], nodeModulesPath)
}

async function reshapeModuleDetails(moduleDetails) {
    moduleDetails = moduleDetails.map((details) => {
        reshaped = {
            name: '',
            version: '',
            description: '',
            authors: [],
            license: {
                type: '',
                text: ''
            }
        }

        if (details.package['name']) {
            reshaped['name'] = details.package['name']
        } else {
            reshaped['name'] = details['name']
        }

        if (details.package['version']) {
            reshaped['version'] = details.package['version']
        }

        if (details.package['description']) {
            reshaped['description'] = details.package['description']
        }

        if (details.package['author'] || details.package['contributors']) {
            let authors = []
            if (details.package['author']) {
                authors.push(details.package['author'])
            }
            if (details.package['contributors']) {
                authors.push(...details.package['contributors'])
            }
            reshaped['authors'] = authors
        }

        if (details.package['license']) {
            reshaped['license']['type'] = details.package['license']
        }

        if (details.license['text']) {
            reshaped['license']['text'] = details.license['text']
        }

        return reshaped
    })
    moduleDetails = moduleDetails.filter((details) => {
        if (details.name === '') {
            return false
        }

        let missingCount = 0
        if (details.version === "") {
            missingCount += 1
        }
        if (details.description === "") {
            missingCount += 1
        }
        if (details.authors.length === 0) {
            missingCount += 1
        }
        if (details.license.type === "") {
            missingCount += 1
        }

        if (missingCount > 2) {
            return false
        }

        return true
    })
    return moduleDetails
}



async function main() {
    if (!await needsNewLicenseCollection()) {
        console.log(`No ${path.basename(outputPath)} update needed`)
        return
    }

    let moduleDetails = await getNodeModuleDetails()
    moduleDetails = await reshapeModuleDetails(moduleDetails)

    const licenseCollection = {
        lastUpdate: await lastNodeModulesUpdateOnDisk(),
        details: moduleDetails
    } 

    await fs.writeFile(
        outputPath,
        JSON.stringify(licenseCollection, null, 4) + "\n",
        { encoding: 'utf-8' }
    )
}

main()