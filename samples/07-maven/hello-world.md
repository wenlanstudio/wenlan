---
title: Hello Maven（普通 Java 工程）
lab:
  lang: java
  build: maven
  entry: Hello
  input: data/input.txt
  output: out/hello
  golden:
    path: out/hello/hello.txt
    content: 'Hello Maven!'
  asserts:
    - kind=match-output
code-exec:
  powershell:
    SESSION: false
---

# Hello Maven

这份讲义只用普通 Java 和 Maven，没有 MapReduce 概念。下面的 `file=` 围栏会在运行时拼成一个
完整的 Maven 工程，编译后直接执行 `Hello.main`，再把输出文件和期望内容比对。

需要在「偏好设置 → 代码执行」里填 `MAVEN_HOME`，或者让系统 `MAVEN_HOME` / `PATH` 能找到
`mvn`。只需要 JDK + Maven，不需要 Hadoop。

## pom.xml

```xml file=pom.xml
<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 http://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>hello</groupId>
  <artifactId>hello-maven</artifactId>
  <version>1.0-SNAPSHOT</version>
  <properties>
    <maven.compiler.source>8</maven.compiler.source>
    <maven.compiler.target>8</maven.compiler.target>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>
</project>
```

## Hello.java

```java file=src/main/java/Hello.java
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

public class Hello {
    public static void main(String[] args) throws Exception {
        String name = Files.readAllLines(Paths.get(args[0])).get(0).trim();
        Path outDir = Paths.get(args[1]);
        Files.createDirectories(outDir);
        Files.write(outDir.resolve("hello.txt"), ("Hello " + name + "!\n").getBytes("UTF-8"));
        System.out.println("Hello " + name + "!");
    }
}
```

## 输入

```file=data/input.txt
Maven
```

### 运行

```maven demo
mvn -B -DskipTests package dependency:build-classpath
```

引擎内部就是跑上面这条命令；入口在执行面板，点「运行整份作业」。工程物化在
`.mdjob/hello-world/`——目录名就是讲义名，固定不变，重复运行复用。`match-output`
会核对 `out/hello/hello.txt` 的内容是否为 `Hello Maven!`；运行报告里的
`artifacts.workdir` 就是它。

### 手动构建与运行

先点一次「运行整份作业」物化出工程，然后像在终端里一样手动 build、run。front-matter 里
`code-exec.powershell.SESSION: false` 让每个块一次性执行、都从讲义目录起跑，`cd`
写相对路径就固定成立。手动块里的 `mvn` 要求在系统 `PATH` 上；偏好设置里的
`MAVEN_HOME` 只服务引擎自身的构建。

```powershell timeout=300 expect='BUILD SUCCESS'
cd .mdjob/hello-world
mvn -B -DskipTests package
```

编译以 `BUILD SUCCESS` 收尾。接着跑 main：

```powershell expect='Hello Maven!'
cd .mdjob/hello-world
java -cp target/classes Hello data/input.txt out/hello
```

输出 `Hello Maven!`，并写出 `out/hello/hello.txt`——内容与「运行整份作业」核对的一致。
